// R2-backed handlers for the routes in blossom.js. Split out so the auth/CORS
// helpers stay small, and so this file is the only place that touches the bucket.
import {
  BLOSSOM_PREFIX, HEX64, PREFLIGHT, authorize, headers, descriptor, isExpired,
  expirationFor, issueTicket, json, text, ticketEnabled,
} from "./blossom.js";

export async function blossomRoute(req, env, ctx, url, verify) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: PREFLIGHT });
  if (!env.R2) {
    return text(503, "No R2 binding. Add [[r2_buckets]] binding = \"R2\" to wrangler.toml.\n");
  }

  const rest = url.pathname.slice(BLOSSOM_PREFIX.length) || "/";

  try {
    if (rest === "/" || rest === "") {
      return json(200, {
        server: "wiki3-blossom",
        version: "1.0.0",
        supported_buds: [1, 2, 6, 11, 12],
        // Where published sites should read bytes from: a Worker cannot fetch another
        // Worker on the same zone, so this is the bucket's public URL, not /blossom.
        blobs: env.BLOB_PUBLIC_URL || null,
      });
    }
    if (rest === "/ticket") {
      if (req.method !== "POST") return json(405, { message: "POST only" });
      return await mintTicket(req, env);
    }
    if (rest === "/allow") {
      if (req.method === "GET") return await allowState(env);
      if (req.method === "POST") return await allowLock(req, env, verify);
      return json(405, { message: "GET or POST only" });
    }
    if (rest === "/missing") {
      if (req.method !== "POST") return json(405, { message: "POST only" });
      return await missing(req, env);
    }
    if (req.method === "PUT" && rest === "/upload") return await upload(req, env, ctx, verify);
    if (req.method === "GET" && rest.startsWith("/list/")) return await list(rest.slice(6), env);

    const hash = rest.slice(1);
    if (HEX64.test(hash)) {
      if (req.method === "GET") return await get(req, env, ctx, hash);
      if (req.method === "HEAD") return await head(env, ctx, hash);
      if (req.method === "DELETE") return await remove(req, env, verify, hash);
    }
    return text(404, "not found\n");
  } catch (e) {
    return json(500, { message: "internal error", error: String(e) });
  }
}

// Which of these blobs is the server already holding?
//
// One request instead of a HEAD per blob. Republishing a 2,000-file site after one edit
// would otherwise spend 2,000 round trips asking "have you got this?", when the answer is
// the same size as the question and the site already knows the whole set.
//
// Two strategies, because a Worker has a subrequest budget: a few hashes are cheaper to
// ask about one at a time, while a large set is answered by walking the bucket's key
// listing (one subrequest per 1,000 keys) and intersecting. The listing is capped, and
// anything not seen counts as missing -- the safe direction, since a redundant upload is
// idempotent and a missing blob would break the published site.
//
// No authorization: blob existence is public (BUD-01 is an unauthenticated GET), so this
// answers nothing a GET would not.
const MISSING_LIMIT = 20000;
const MISSING_DIRECT = 24;
const LIST_PAGE = 1000;
const LIST_MAX_PAGES = 30;

async function missing(req, env) {
  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { message: 'expected {"hashes":["<sha256>", ...]}' });
  }
  const candidates = Array.isArray(body?.hashes) ? body.hashes : null;
  if (!candidates) return json(400, { message: 'hashes: ["<sha256>", ...] is required' });
  if (candidates.length > MISSING_LIMIT) {
    return json(413, { message: `too many hashes (limit ${MISSING_LIMIT})` });
  }

  // Anything that is not a sha256 cannot be held here, so it counts as missing rather
  // than as an error: the caller gets a usable answer, and its own bad paths fail at
  // upload with a message that names them.
  const invalid = candidates.filter((hash) => !HEX64.test(hash));
  const wanted = new Set(candidates.filter((hash) => HEX64.test(hash)));

  if (wanted.size <= MISSING_DIRECT) {
    const absent = [];
    for (const hash of wanted) {
      const object = await env.R2.head(hash).catch(() => null);
      // An expired blob reads as absent, so it has to be uploaded again.
      if (!object || isExpired(object)) absent.push(hash);
    }
    return json(200, { missing: absent, checked: wanted.size, invalid: invalid.length });
  }

  const found = new Set();
  let cursor;
  let pages = 0;
  do {
    const page = await env.R2.list({ limit: LIST_PAGE, cursor });
    for (const object of page.objects) {
      if (!wanted.has(object.key) || isExpired(object)) continue;
      found.add(object.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
    pages++;
  } while (cursor && found.size < wanted.size && pages < LIST_MAX_PAGES);

  const absent = [...wanted].filter((hash) => !found.has(hash));
  return json(200, { missing: absent, checked: wanted.size, listed: pages, invalid: invalid.length });
}

async function upload(req, env, ctx, verify) {
  const auth = await authorize(req, env, verify);
  if (!auth.ok) return json(auth.status, { message: auth.error });
  const denied = await denyWrite(env, auth);
  if (denied) return denied;
  if (!req.body) return json(400, { message: "missing body" });

  const type = req.headers.get("content-type") || "application/octet-stream";
  const metadata = { pubkey: auth.identity, type };
  const expiresAt = expirationFor(req, env);
  if (expiresAt) metadata.expireAt = String(expiresAt);

  // A ticket carries no signed hash, so the server derives the address itself. That
  // is the honest option: the body is the content, and the key must match it.
  if (!HEX64.test(auth.hash || "")) {
    if (auth.via !== "ticket") {
      return json(400, { message: 'authorization needs an "x" tag holding the sha256 of the body' });
    }
    const body = new Uint8Array(await req.arrayBuffer());
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", body))]
      .map((b) => b.toString(16).padStart(2, "0")).join("");

    const already = await env.R2.head(hash);
    if (already && !isExpired(already)) {
      return json(200, descriptor(req, hash, already.size, already.httpMetadata?.contentType || type,
        Math.floor(already.uploaded.getTime() / 1000)));
    }
    const object = await env.R2.put(hash, body, { httpMetadata: { contentType: type }, customMetadata: metadata });
    return json(200, descriptor(req, hash, object?.size ?? body.length, type, Math.floor(Date.now() / 1000)));
  }

  // Content addressing makes re-upload pointless: if the blob is already here and
  // has not expired, answer with its descriptor.
  const existing = await env.R2.head(auth.hash);
  if (existing && !isExpired(existing)) {
    return json(200, descriptor(req, auth.hash, existing.size, existing.httpMetadata?.contentType || type,
      Math.floor(existing.uploaded.getTime() / 1000)));
  }

  // Hash and store the same stream, so a body never has to fit in memory.
  const [toStore, toHash] = req.body.tee();
  const digest = new crypto.DigestStream("SHA-256");
  const hashed = toHash.pipeTo(digest).then(() => digest.digest);
  const stored = env.R2.put(auth.hash, toStore, {
    httpMetadata: { contentType: type },
    customMetadata: metadata,
  });
  const [object, bytes] = await Promise.all([stored, hashed]);

  const actual = [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (actual !== auth.hash) {
    // The signed event promised different bytes, so this object must not survive.
    ctx?.waitUntil?.(env.R2.delete(auth.hash));
    return json(400, { message: `hash mismatch: body is ${actual}, authorization says ${auth.hash}` });
  }

  return json(200, descriptor(req, auth.hash, object?.size ?? 0, type, Math.floor(Date.now() / 1000)));
}

// `bytes=a-b`, `bytes=a-`, `bytes=-n`. R2 wants {offset, length}, and handing it the
// raw header (as some implementations do) throws on an open-ended range.
function parseRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(value || "").trim());
  if (!match) return null;
  const [, startRaw, endRaw] = match;
  if (!startRaw && !endRaw) return null;

  if (!startRaw) {
    const suffix = Number(endRaw);
    if (!suffix) return null;
    return { offset: Math.max(0, size - suffix), length: Math.min(suffix, size) };
  }
  const offset = Number(startRaw);
  const end = endRaw ? Number(endRaw) : size - 1;
  if (!Number.isFinite(offset) || offset >= size) return null;
  return { offset, length: Math.min(end, size - 1) - offset + 1 };
}

async function get(req, env, ctx, hash) {
  const wanted = req.headers.get("range");
  // A range needs the object size, so peek at the metadata first rather than letting
  // R2 guess from the header.
  let object;
  if (wanted) {
    const meta = await env.R2.head(hash);
    if (meta === null) return text(404, "not found\n");
    const range = parseRange(wanted, meta.size);
    if (!range) {
      return text(416, "range not satisfiable\n", { "content-range": `bytes */${meta.size}` });
    }
    object = await env.R2.get(hash, { range, onlyIf: req.headers });
  } else {
    object = await env.R2.get(hash, { onlyIf: req.headers });
  }

  if (object === null) return text(404, "not found\n");
  if (!("body" in object)) return new Response(null, { status: 304, headers: headers() });
  if (isExpired(object)) {
    ctx?.waitUntil?.(env.R2.delete(hash));
    return text(404, "expired\n");
  }

  const out = new Headers(headers());
  object.writeHttpMetadata(out);
  out.set("etag", object.httpEtag);
  out.set("accept-ranges", "bytes");

  const range = wanted ? object.range : null;
  if (range && "offset" in range && "length" in range) {
    out.set("content-range", `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`);
  }
  out.set("content-length", String(range && "length" in range ? range.length : object.size));
  // R2 reports a range spanning the whole object even for a plain GET, so the status
  // has to follow whether the client asked for a range.
  return new Response(object.body, { status: wanted ? 206 : 200, headers: out });
}

async function head(env, ctx, hash) {
  const object = await env.R2.head(hash);
  if (object === null) return text(404, "not found\n");
  if (isExpired(object)) {
    ctx?.waitUntil?.(env.R2.delete(hash));
    return text(404, "expired\n");
  }
  const out = new Headers(headers());
  object.writeHttpMetadata(out);
  out.set("content-length", String(object.size));
  out.set("etag", object.httpEtag);
  out.set("x-sha-256", hash);
  return new Response(null, { status: 200, headers: out });
}

async function remove(req, env, verify, hash) {
  const auth = await authorize(req, env, verify);
  if (!auth.ok) return json(auth.status, { message: auth.error });
  const denied = await denyWrite(env, auth);
  if (denied) return denied;

  const object = await env.R2.head(hash);
  if (object === null) return text(404, "not found\n");
  if (object.customMetadata?.pubkey !== auth.identity) {
    return json(403, { message: "only the identity that uploaded a blob may delete it" });
  }
  await env.R2.delete(hash);
  return json(200, { message: "deleted", sha256: hash });
}

async function list(pubkey, env) {
  if (!HEX64.test(pubkey)) return json(400, { message: "list takes a 64-character hex pubkey" });

  const found = [];
  let cursor;
  do {
    const page = await env.R2.list({ cursor, limit: 1000, include: ["customMetadata", "httpMetadata"] });
    for (const object of page.objects) {
      if (object.customMetadata?.pubkey !== `nostr:${pubkey}` || isExpired(object)) continue;
      found.push({
        url: BLOSSOM_PREFIX + "/" + object.key,
        sha256: object.key,
        size: object.size,
        type: object.customMetadata?.type || "application/octet-stream",
        uploaded: Math.floor(object.uploaded.getTime() / 1000),
      });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  return json(200, found);
}

// ---- write allow list ------------------------------------------------------
// A shared PoC bucket should not accept writes from anyone who can sign, but the
// pubkey belongs to whichever browser publishes, so it is registered the first time
// a page locks it (trust on first use) instead of being baked into the deployment.

const ALLOW_KEY = "_allow.json"; // not 64 hex, so it can never collide with a blob

async function readAllow(env) {
  const object = await env.R2.get(ALLOW_KEY);
  if (!object) return [];
  try {
    const parsed = JSON.parse(await object.text());
    return Array.isArray(parsed.pubkeys) ? parsed.pubkeys.filter((key) => HEX64.test(key)) : [];
  } catch {
    return [];
  }
}

const envAllow = (env) => String(env?.ALLOWED_PUBKEYS || "")
  .split(",").map((key) => key.trim().toLowerCase()).filter((key) => HEX64.test(key));

// Reads are open; only writing needs the key to be on the list once one exists.
async function allowState(env) {
  const stored = await readAllow(env);
  const configured = envAllow(env);
  const pubkeys = [...new Set([...configured, ...stored])];
  return json(200, { locked: pubkeys.length > 0, pubkeys, source: stored.length ? "r2" : configured.length ? "config" : "none" });
}

async function allowLock(req, env, verify) {
  const auth = await authorize(req, env, verify);
  if (!auth.ok) return json(auth.status, { message: auth.error });

  const stored = await readAllow(env);
  const configured = envAllow(env);
  const pubkeys = [...new Set([...configured, ...stored])];

  if (pubkeys.length && !pubkeys.includes(auth.pubkey)) {
    return json(403, { message: "a different key already locked this server", pubkeys });
  }
  if (!stored.includes(auth.pubkey)) {
    await env.R2.put(ALLOW_KEY, JSON.stringify({
      pubkeys: [...stored, auth.pubkey],
      lockedAt: new Date().toISOString(),
    }), { httpMetadata: { contentType: "application/json" } });
  }
  return json(200, { locked: true, pubkeys: [...new Set([...configured, ...stored, auth.pubkey])], source: "r2" });
}

// Returns a response when the write must be refused, null when it may proceed.
// Tickets come from a Cloudflare login, i.e. the account that owns the bucket, so the
// Nostr allow list does not apply to them.
async function denyWrite(env, auth) {
  if (auth.via === "ticket") return null;
  const stored = await readAllow(env);
  const pubkeys = [...new Set([...envAllow(env), ...stored])];
  if (!pubkeys.length) return null;
  if (pubkeys.includes(auth.pubkey)) return null;
  return json(403, {
    message: "this key may not write here; the server is locked to another pubkey",
    allowed: pubkeys,
  });
}

// A Cloudflare access token proves the caller owns the account, so possession of one
// is what turns into a short-lived write ticket. Verified against the API rather than
// trusted from the client.
async function mintTicket(req, env) {
  if (!ticketEnabled(env)) return json(503, { message: "TICKET_SECRET is not set on this server" });
  const header = req.headers.get("authorization") || "";
  if (!header.startsWith("Bearer ")) return json(401, { message: "send the Cloudflare access token as a bearer" });

  const upstream = await fetch("https://api.cloudflare.com/client/v4/accounts", {
    headers: { authorization: header },
  });
  const data = await upstream.json().catch(() => ({}));
  const accounts = Array.isArray(data.result) ? data.result.map((account) => account.id).filter(Boolean) : [];
  if (!upstream.ok || !accounts.length) {
    return json(403, { message: "that token does not authorise any Cloudflare account" });
  }

  const issued = await issueTicket(env, `cf:${accounts.sort().join(",")}`);
  return json(200, issued);
}
