// The site's own content, served from the blob store instead of from `[assets]`.
//
// This is the difference between a published site and a deployed one. The app shell
// (`/lab`, `/static`, the kernels) is build output and arrives with a deploy; the pages
// and their notebooks are content, and content is written by whoever holds this
// account's Cloudflare auth. So:
//
//   GET  /site/current   -> { cid, publishedAt } for the live tree
//   PUT  /site/current   -> point the site at a tree that is already in the bucket
//
// The pointer holds only a CID. The tree is a blob like everything else, so it is fetched
// by hash and verified against it -- the server never trusts a page's idea of what the
// site is made of.

import { HEX64, authorize, isExpired, json } from "../browser-origin/blossom.js";

// Two pointers, one bucket. The drafting site (a workers.dev host) and the published one
// (wiki3.dev) are the same Worker but not the same content: syncing from the editor moves
// the draft, and only an explicit promotion moves what readers see.
const POINTERS = {
  prod: "__site/current.json",
  draft: "__site/draft.json",
};
const TREE_TTL_MS = 20000;

// One entry per site per isolate, because every request would otherwise cost an R2 read.
const cache = new Map();

/**
 * Which site a request belongs to: the drafting host, or the one readers use.
 *
 * A `?site=` override exists because the promotion has to be written from the drafting
 * origin -- that is where the editor and its drive live -- and it must be allowed to name
 * the published site explicitly.
 */
export function siteOf(url, override) {
  if (override === "prod" || override === "draft") return override;
  return url.hostname.endsWith(".workers.dev") ? "draft" : "prod";
}

// Where a deployment that was never configured records who owns it.
const OWNER = "__site/owner.json";

/** Who may point this site at a new tree. Empty means nobody: deploy the assets instead. */
function publishers(env) {
  return new Set(
    String(env.SITE_PUBLISHERS || "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean),
  );
}

/**
 * Does this identity hold the account that owns the site?
 *
 * A ticket's subject is `cf:<account ids>` — every account the token can see, because that
 * is what the token was checked against. So a `cf:` entry matches when its account is in
 * that list, rather than when the whole string is equal: a token that can see two accounts
 * is still the owner's token.
 */
function mayPublish(identity, allowed) {
  for (const entry of allowed) {
    if (entry === identity) return true;
    if (!entry.startsWith("cf:") || !identity.startsWith("cf:")) continue;
    const wanted = entry.slice(3);
    const accounts = identity.slice(3).split(",");
    if (accounts.includes(wanted)) return true;
  }
  return false;
}

/**
 * May this identity point the site at a tree?
 *
 * `SITE_PUBLISHERS` is a deployment's answer, and it is the one to use when it is set.
 *
 * A site that was deployed without it -- which is what the one-click template produces --
 * used to be read-only until somebody found their account id and edited a config file. That
 * is the step that makes a self-hosted site feel unfinished, and it is also the step where
 * people paste the wrong id. So an unset list falls back to a claim kept in the bucket:
 * the first authorised publish onto a site that has published nothing yet records the
 * identity that did it, and that identity is the owner from then on.
 *
 * The window for a claim is therefore exactly "deployed, has content in the bucket, published
 * nothing", and the only way into it is to complete Cloudflare consent for an account. If a
 * stranger gets there first the owner can delete `__site/owner.json` and publish again.
 */
async function permitPublisher(env, identity, site) {
  const configured = publishers(env);
  if (configured.size) {
    return mayPublish(identity, configured)
      ? { ok: true }
      : {
          ok: false,
          message: `this site belongs to another Cloudflare account; ${identity} may not publish to it`,
        };
  }

  const record = await env.R2.get(OWNER)
    .then((object) => object?.json())
    .catch(() => null);
  if (record?.identity) {
    return mayPublish(identity, new Set([record.identity]))
      ? { ok: true }
      : { ok: false, message: `this site is claimed by ${record.identity}` };
  }

  if (await readPointer(env, site)) {
    return {
      ok: false,
      message:
        "this site has a published tree but no publisher on record; set SITE_PUBLISHERS on the Worker",
    };
  }

  await env.R2.put(
    OWNER,
    JSON.stringify({ identity, claimedAt: new Date().toISOString(), site }),
    { httpMetadata: { contentType: "application/json" } },
  );
  return { ok: true, claimed: true };
}

async function readPointer(env, site) {
  const object = await env.R2.get(POINTERS[site] || POINTERS.prod);
  if (!object) return null;
  const pointer = await object.json().catch(() => null);
  return pointer && HEX64.test(pointer.cid || "") ? pointer : null;
}

/** The live tree: { path: { sha256, size, type } }, or null when nothing is published. */
async function currentTree(env, site) {
  const now = Date.now();
  const cached = cache.get(site) || { at: 0, cid: null, tree: null };
  if (now - cached.at < TREE_TTL_MS) return cached.tree;

  const pointer = await readPointer(env, site);
  if (!pointer) {
    cache.set(site, { at: now, cid: null, tree: null });
    return null;
  }
  if (cached.cid === pointer.cid) {
    cached.at = now;
    return cached.tree;
  }

  const object = await env.R2.get(pointer.cid);
  if (!object) {
    cache.set(site, { at: now, cid: null, tree: null });
    return null;
  }
  const bytes = new Uint8Array(await object.arrayBuffer());
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const actual = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (actual !== pointer.cid) {
    // The blob under this key is not the tree the pointer names. Refuse rather than serve
    // a site made of someone else's paths.
    cache.set(site, { at: now, cid: null, tree: null });
    return null;
  }

  const tree = JSON.parse(new TextDecoder().decode(bytes));
  cache.set(site, { at: now, cid: pointer.cid, tree });
  return tree;
}

/** Requests arrive without the extension the build gave the file, so try the usual forms. */
function pick(tree, pathname) {
  const candidates = [pathname];
  if (pathname.endsWith("/")) candidates.push(`${pathname}index.html`);
  else candidates.push(`${pathname}.html`, `${pathname}/index.html`);
  for (const candidate of candidates) {
    if (tree[candidate]) return { path: candidate, entry: tree[candidate] };
  }
  return null;
}

/**
 * Serve a published page, or return null so the caller falls through to the assets.
 * The blob's own hash is the ETag, so a page is revalidated without being re-sent.
 */
export async function serveContent(req, env, url, site = siteOf(url)) {
  if (req.method !== "GET" && req.method !== "HEAD") return null;
  const tree = await currentTree(env, site);
  if (!tree) return null;

  const pathname = decodeURIComponent(url.pathname);

  // The app shell owns `/` and `/index.html`. Both are the JupyterLite launcher, and the
  // lite apps read their configuration out of that page (`jupyter-config-data`): every
  // app fetches `/index.html` for its parent directory, so answering it with a wiki page
  // breaks /lab and /notebooks outright. The launcher redirects itself to `appUrl`
  // (`./wiki`), which is the site's front page -- and from `/wiki/` the page's relative
  // links resolve correctly, which is why the front page must not be served from `/`.
  if (pathname === "/" || pathname === "/index.html") return null;

  // The app's own files are not site content. An older publish may name `/static/...`,
  // and answering that from the bucket instead of from the assets a deploy just shipped
  // is how a browser ends up running a stale script: the deploy looks successful and the
  // page keeps behaving like the previous version.
  if (pathname.startsWith("/static/") || pathname.startsWith("/extensions/")) return null;

  const hit = pick(tree, pathname);
  if (!hit) return null;

  const etag = `"${hit.entry.sha256}"`;
  if (req.headers.get("if-none-match") === etag) {
    return new Response(null, { status: 304, headers: { etag, "x-site-cid": cached.cid } });
  }

  const object = await env.R2.get(hit.entry.sha256);
  if (!object || isExpired(object)) return null;

  return new Response(req.method === "HEAD" ? null : object.body, {
    headers: {
      "content-type": hit.entry.type || "application/octet-stream",
      // Short, because republishing is meant to be immediate and happens in this browser.
      "cache-control": "public, max-age=60",
      etag,
      "x-site-cid": (cache.get(site) || {}).cid,
      "x-site-path": hit.path,
    },
  });
}

/**
 * Point the site at a tree that is already in the bucket.
 *
 * The body is `{ cid }` and nothing else: the tree is fetched and hashed here, so a
 * caller cannot describe a site that does not exist. Authorisation is a Ticket minted
 * from a Cloudflare access token, and the identity it carries has to be listed in
 * SITE_PUBLISHERS -- i.e. the authorising account is the account that owns this site.
 */
export async function publishPointer(req, env, verify, site = "prod") {
  const auth = await authorize(req, env, verify, { actions: ["publish"] });
  if (!auth.ok) return json(auth.status, { message: auth.error });

  const permitted = await permitPublisher(env, auth.identity, site);
  if (!permitted.ok) return json(403, { message: permitted.message });

  const body = await req.json().catch(() => null);
  const cid = body?.cid;
  if (!HEX64.test(cid || "")) return json(400, { message: 'expected {"cid": "<sha256>"}' });

  const object = await env.R2.get(cid);
  if (!object) return json(404, { message: `no tree blob ${cid} in the bucket — publish the blobs first` });

  const pointer = { cid, publishedAt: new Date().toISOString(), by: auth.identity, site };
  await env.R2.put(POINTERS[site], JSON.stringify(pointer), {
    httpMetadata: { contentType: "application/json" },
  });
  cache.delete(site);

  return json(200, pointer);
}

/**
 * Make the published site point at the tree the draft already points at.
 *
 * This is the whole of "publish to wiki3.ai": no reading, no rendering, no upload. The
 * draft pointer already names a tree that is in the bucket -- the editor put it there when
 * it synced -- so promotion copies one key.
 */
export async function promotePointer(req, env, verify) {
  const auth = await authorize(req, env, verify, { actions: ["publish"] });
  if (!auth.ok) return json(auth.status, { message: auth.error });

  const permitted = await permitPublisher(env, auth.identity, "prod");
  if (!permitted.ok) return json(403, { message: permitted.message });

  const draft = await readPointer(env, "draft");
  if (!draft) {
    return json(404, { message: "nothing has been synced yet — sync from the editor first" });
  }
  if (!(await env.R2.get(draft.cid))) {
    return json(404, { message: `the draft tree ${draft.cid} is not in the bucket` });
  }

  const pointer = {
    cid: draft.cid,
    publishedAt: new Date().toISOString(),
    by: auth.identity,
    from: "draft",
  };
  await env.R2.put(POINTERS.prod, JSON.stringify(pointer), {
    httpMetadata: { contentType: "application/json" },
  });
  cache.delete("prod");

  return json(200, pointer);
}

/** The pointer without the tree: what GET /site/current answers. */
export async function currentPointer(env, site = "prod") {
  const pointer = await readPointer(env, site);
  return pointer
    ? { cid: pointer.cid, publishedAt: pointer.publishedAt, site }
    : { cid: null, site };
}
