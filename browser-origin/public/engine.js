// engine.js -- publishing, as a module anything on this origin can import.
//
// There are two callers: the control page (`publish.js`) and the JupyterLite extension
// (`jupyterlab-publish`). Both want the same thing -- store the bytes, upload the blobs
// that the server is missing, then deploy a Worker that is nothing but an index of
// hashes -- so the implementation lives here once. No DOM: callers hand in files and get
// a result back, and progress arrives through a callback.
//
// Everything it talks to is on this origin: `/blossom` for blobs and `/host/api/*` for
// the Cloudflare relay, because api.cloudflare.com sends no CORS headers.

import { memoryStore, openStore } from "./blobs.js";
import {
  backup,
  currentIdentity,
  exportLocalKey,
  forgetLocalKey,
  forgetTicket,
  importLocalKey,
  sessionTicket,
  writeCredential,
} from "./blossom.js";
import { buildManifest, manifestTree, readerSource } from "./manifest.js";

const AUTH_URL = "https://dash.cloudflare.com/oauth2/auth";
const RELAY = "/host/api";
const CONFIG_URL = "/wiki3/config.json";
const STORE_KEY = "wiki3.publish";
const TOKEN_KEY = "wiki3.publish.token";
// A script uploaded through the API is compiled with this compatibility date.
const COMPAT_DATE = "2026-11-01";

// Space-delimited, and must be a subset of the client's registered scopes.
// Cloudflare's consent page lists the scopes from this authorization request --
// omitting it produces "0 total permissions" and a disabled Authorize button.
export const DEFAULT_SCOPES = "workers-scripts.write workers-scripts.read account-settings.read";

// Above this, base64-inlining files would exceed the 3 MiB Free-plan script limit, so
// the static-assets upload API is used instead.
const INLINE_LIMIT = 1.5 * 1024 * 1024;

const isClientId = (value) => /^[0-9a-f]{32}$/i.test(value);

// ---- configuration ---------------------------------------------------------
// Ids and hostnames only, never tokens. The client ID is a public PKCE client, so
// shipping a default in the deployment is safe; the file lets one deployment be ready
// for visitors without them ever seeing a setup page.

export function readConfig() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
  } catch {
    saved = {};
  }
  return {
    clientId: saved.clientId || "",
    accountId: saved.accountId || "",
    workerName: saved.workerName || "",
    domain: saved.domain || "",
    zone: saved.zone || "",
    scopes: saved.scopes || "",
    // The host the editor belongs to. The deployment ships it, so every host can say
    // where editing happens instead of failing somewhere later with a 503.
    draftOrigin: saved.draftOrigin || "",
  };
}

export function saveConfig(patch) {
  const next = { ...readConfig(), ...patch };
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(next));
  } catch {
    // Private mode: publishing still works, it just re-asks for consent next time.
  }
  return next;
}

/** Stored values, with the deployment defaults filled in behind them. */
export async function loadConfig() {
  const saved = readConfig();
  // Only what is set: readConfig() names every field, and an empty one must not be
  // mistaken for a deliberate choice that overrides the deployment.
  const set = (values) => Object.fromEntries(Object.entries(values).filter(([, value]) => value));
  try {
    const response = await fetch(CONFIG_URL, { cache: "no-cache" });
    if (!response.ok) return saved;
    const shipped = await response.json();
    // Read even when a client id is saved: the shipped file also carries the things that
    // are not secrets and not per-browser, like which host is the drafting one.
    return { ...set(shipped), ...set(saved) };
  } catch {
    return saved;
  }
}

// ---- session ---------------------------------------------------------------
// The access token lives in sessionStorage: a reload in the same tab skips consent, but
// closing the tab drops it. It is dropped again on 401.

let accessToken = null;

function readToken() {
  if (accessToken) return accessToken;
  try {
    accessToken = sessionStorage.getItem(TOKEN_KEY) || null;
  } catch {
    accessToken = null;
  }
  return accessToken;
}

function writeToken(token) {
  accessToken = token;
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // nothing to do: the in-memory copy still covers this page
  }
}

/**
 * Whether this tab holds a Cloudflare session that has not been dropped.
 *
 * True is not the same as "still valid": the token is proved by `ensureSession` when it is
 * used. It is enough for the caller to know whether publishing can start without asking,
 * because a popup opened from a save rather than from a click is a popup the browser blocks.
 */
export function signedIn() {
  return Boolean(readToken());
}

export function forgetToken() {
  writeToken(null);
}

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

async function s256(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(digest);
}

export const redirectUri = () => location.origin + "/host/oauth-callback";

async function exchangeCode({ code, verifier, clientId }) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: clientId,
    redirect_uri: redirectUri(),
    code_verifier: verifier,
  });
  const res = await fetch(`${RELAY}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `token exchange failed (${res.status})`);
  }
  writeToken(data.access_token);
  return data.access_token;
}

/**
 * Open the consent popup and resolve with an access token.
 *
 * This is the only popup left in the flow. Cloudflare's consent screen cannot be
 * embedded, and the callback page hands the code back to this window, so a popup for
 * the authorization itself is unavoidable -- but it is 520x700 of Cloudflare and then
 * it closes, rather than a second copy of this app.
 */
export function authorize({ clientId, scopes = DEFAULT_SCOPES, onStatus = () => {} } = {}) {
  if (!clientId) {
    throw new Error(
      "No OAuth client is configured for this site yet. Open /wiki3/setup once to create one " +
      "(it needs an API token with the OAuth Client Write role).",
    );
  }
  if (!isClientId(clientId)) {
    throw new Error(
      `"${clientId}" is not a client ID -- it should be 32 hex characters. ` +
      "Open /wiki3/setup and pick one from the list.",
    );
  }

  const verifier = b64url(randomBytes(48));
  const state = b64url(randomBytes(16));

  return s256(verifier).then((challenge) => {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri(),
      state,
      scope: scopes || DEFAULT_SCOPES,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });

    const popup = window.open(
      `${AUTH_URL}?${params.toString().replace(/\+/g, "%20")}`,
      "wiki3-cloudflare-oauth",
      "width=520,height=700",
    );
    if (!popup) throw new Error("The sign-in popup was blocked. Allow popups for this site and try again.");
    onStatus("Waiting for Cloudflare consent in the popup…");

    return new Promise((resolve, reject) => {
      // Cloudflare answers a bad client_id by redirecting to /oauth/error, which can
      // render as "Page not found". Watching for the closed popup is what turns that
      // into a message instead of a spinner that never stops.
      const watch = setInterval(() => {
        if (!popup.closed) return;
        finish();
        reject(new Error(
          "The sign-in window closed before Cloudflare finished. If it showed an error page, " +
          "this client ID no longer exists -- open /wiki3/setup and pick an existing client.",
        ));
      }, 500);

      const onMessage = async (event) => {
        if (event.origin !== location.origin) return;
        const msg = event.data || {};
        if (msg.type !== "wiki3-oauth") return;
        finish();
        if (msg.error) return reject(new Error(msg.error_description || msg.error));
        if (msg.state !== state) return reject(new Error("OAuth state mismatch -- start again."));
        try {
          resolve(await exchangeCode({ code: msg.code, verifier, clientId }));
        } catch (error) {
          reject(error);
        }
      };

      const finish = () => {
        clearInterval(watch);
        window.removeEventListener("message", onMessage);
      };

      window.addEventListener("message", onMessage);
    });
  });
}

/**
 * The current session token, authorizing when there is none that still works.
 *
 * A token in `sessionStorage` is not a live session: Cloudflare's access tokens expire,
 * and a token minted in one tab is not there in the next. So it is proved with the
 * cheapest call that exercises it -- minting a ticket -- and if that is refused the
 * token is dropped and consent is asked for again. Without this a second sync in a
 * browser that still held yesterday's token failed before it had a chance to sign in.
 */
export async function ensureSession({ clientId, scopes, onStatus } = {}) {
  const existing = readToken();
  if (existing) {
    // Null means the server refused the token; a thrown error means we could not ask.
    const ticket = await sessionTicket();
    if (ticket) return existing;
    writeToken(null);
    forgetTicket();
  }
  return authorize({ clientId, scopes, onStatus });
}

/**
 * Make the published site serve the tree this browser synced.
 *
 * A pointer move, not a publish. The draft pointer already names a tree in the bucket, so
 * this renders nothing, reads nothing and uploads nothing -- it authorises one request and
 * copies one key. A site with no changes promotes as cheaply as one with a hundred pages.
 */
export async function promoteDraft({ onStatus = () => {}, onLog = () => {} } = {}) {
  const credential = await writeCredential("publish");
  onStatus(
    credential.via === "ticket"
      ? "Making the synced tree live…"
      : `Making the synced tree live, signed by ${credential.npub}…`,
  );
  const response = await fetch(`${location.origin}/site/promote`, {
    method: "POST",
    headers: { authorization: credential.header },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // The ticket endpoint -- like the one above -- lives on the drafting Worker, the only
    // deployment that holds the signing secret. Asking elsewhere answers 503, which reads
    // as a broken site rather than as "you are on the wrong host".
    if (response.status === 503) {
      throw new Error(
        "This deployment cannot authorise a publish, so it is not the drafting site. " +
          "Publish from the workers.dev URL: the live site serves the same tree, and promoting it costs nothing.",
      );
    }
    throw new Error(data.message || `the site refused the promotion (${response.status})`);
  }
  onLog(`published ${String(data.cid || "").slice(0, 12)} (promoted from the draft)`);
  return data;
}

// ---- the identity that publishes -------------------------------------------
// A site can be locked to a Cloudflare account or to a Nostr key, and the editor has to be
// able to say which one it would use, import a key someone already has, hand one back so it
// can travel to another browser, and forget it.

/** Who would sign a publish right now: `{source, pubkey, npub}`, or null. */
export async function siteIdentity() {
  return currentIdentity();
}

/** Use an existing key: an `nsec1…` or 64 hex characters. Returns its npub. */
export async function importSiteKey(input) {
  const npub = await importLocalKey(input);
  forgetTicket();
  return { npub };
}

/** The key this browser holds, as an nsec, so it can be used somewhere else. */
export function exportSiteKey() {
  return exportLocalKey();
}

/** Stop publishing with a key: forget it, and any ticket minted from a session. */
export function forgetSiteKey() {
  forgetLocalKey();
  forgetTicket();
}

/**
 * Make a key for this site.
 *
 * A key per site is the point: it is a credential the site's allow list names, not a
 * person's identity, so it should not be the nsec someone signs Nostr notes with.
 */
export async function generateSiteKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return importSiteKey(hex);
}

// ---- Cloudflare API through the relay --------------------------------------
// The token never goes to a third party: `/host/api/*` is this same Worker, which
// forwards the call and stores nothing.

export async function api(path, init = {}) {
  const token = readToken();
  if (!token) throw new Error("Not signed in to Cloudflare yet.");
  const res = await fetch(RELAY + path, {
    ...init,
    headers: { ...(init.headers || {}), authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    forgetToken();
    throw new Error("The authorization expired -- select Publish again to re-authorize.");
  }
  const detail = (data.errors || []).map((entry) => entry.message).join("; ");
  if (!res.ok || data.success === false) throw new Error(detail || data.error || `API error ${res.status}`);
  return data.result;
}

export async function listAccounts() {
  return api("/accounts").catch(() => []);
}

// ---- files -----------------------------------------------------------------

const TYPES = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json",
  ipynb: "application/json",
  txt: "text/plain; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  wasm: "application/wasm",
};

const extensionOf = (path) => (String(path).match(/\.([^./]+)$/) || [, ""])[1].toLowerCase();

export const typeOf = (path) => TYPES[extensionOf(path)] || "application/octet-stream";

/** Text, base64 or raw bytes in; bytes out. */
export function toBytes(file) {
  if (file.data instanceof Uint8Array) return file.data;
  if (typeof file.base64 === "string") {
    const raw = atob(file.base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  }
  return new TextEncoder().encode(String(file.text ?? ""));
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Chunked rather than spread: a 2 MB page would blow the argument limit. */
export function toBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b || 0) >> 4)];
    out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c || 0) >> 6)];
    out += c === undefined ? "=" : B64[c & 63];
  }
  return out;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const workerNameFor = (title, fallback = "wiki3-page") => {
  const slug = String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const name = slug ? `wiki3-${slug}` : fallback;
  // Workers script names are lowercase alphanumerics and dashes, 1..63 characters.
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name) ? name : fallback;
};

/**
 * A name the caller chose, made legal but otherwise left alone.
 *
 * Distinct from `workerNameFor`, which is deriving a name from a title and therefore
 * prefixes it: passing "wiki3-site" through that would produce "wiki3-wiki3-site".
 */
export const workerNameFrom = (name, fallback = "wiki3-page") => {
  const slug = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(slug) ? slug : fallback;
};

// ---- deployment ------------------------------------------------------------

// A standalone Worker with the files inlined. The fallback for when the blob store is
// unavailable: publishing stays a single PUT on the script endpoint.
function buildWorkerSource(files) {
  const map = {};
  for (const file of files) map[file.path] = [file.type, toBase64(file.data)];
  return `const FILES = ${JSON.stringify(map)};
const PUBLISHED_AT = ${JSON.stringify(new Date().toISOString())};
const cache = new Map();
function file(path) {
  if (cache.has(path)) return cache.get(path);
  const hit = FILES[path];
  if (!hit) return null;
  const raw = atob(hit[1]);
  const data = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  const entry = { type: hit[0], data };
  cache.set(path, entry);
  return entry;
}
function listing() {
  const top = new Set();
  for (const path of Object.keys(FILES)) {
    const parts = path.split("/").filter(Boolean);
    if (parts.length) top.add(parts.length > 1 ? parts[0] + "/" : parts[0]);
  }
  const rows = [...top].sort().map((name) => {
    const href = "/" + name.split("/").map(encodeURIComponent).join("/");
    return '<li><a href="' + href + '">' + name.replace(/&/g, "&amp;").replace(/</g, "&lt;") + "</a></li>";
  }).join("");
  return '<!doctype html><meta charset="utf-8"><title>Files</title>' +
    '<style>body{font-family:system-ui;margin:2rem;line-height:1.9}a{color:#176b4a}</style>' +
    "<h1>Files</h1><ul>" + rows + "</ul>";
}
export default {
  async fetch(request) {
    let path = decodeURIComponent(new URL(request.url).pathname);
    if (path.endsWith("/")) path += "index.html";
    let hit = file(path);
    if (!hit && !path.includes(".")) hit = file(path.replace(new RegExp("/+$"), "") + "/index.html");
    if (!hit && path === "/index.html") {
      return new Response(listing(), { headers: { "content-type": "text/html; charset=utf-8" } });
    }
    if (!hit) return new Response("404 not found", { status: 404, headers: { "content-type": "text/plain" } });
    return new Response(hit.data, {
      headers: { "content-type": hit.type, "cache-control": "no-cache", "x-published-by": "wiki3", "x-published-at": PUBLISHED_AT },
    });
  },
};
`;
}

// Serves everything from the static-assets binding instead of inlining files.
const ASSETS_WORKER = `export default { fetch(request, env) { return env.ASSETS.fetch(request); } };`;

async function uploadScript(account, workerName, metadata, source) {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append("worker.js", new Blob([source], { type: "application/javascript+module" }), "worker.js");
  await api(`/deploy?account=${account.id}&name=${encodeURIComponent(workerName)}`, { method: "PUT", body: form });

  // A raw script upload creates the version but leaves workers.dev unrouted, which
  // surfaces as `error code: 1042`. Wrangler enables it with this extra call.
  await api(`/enable-subdomain?account=${account.id}&name=${encodeURIComponent(workerName)}`, { method: "POST" });
}

async function deployAssets(files, account, workerName, onStatus) {
  const manifest = {};
  const byHash = new Map();
  for (const file of files) {
    const b64 = toBase64(file.data);
    // Cloudflare hashes the base64 content plus the extension, truncated to 32 hex.
    const hash = (await sha256Hex(b64 + extensionOf(file.path))).slice(0, 32);
    manifest[file.path] = { hash, size: file.data.length };
    byHash.set(hash, b64);
  }

  onStatus(`Registering ${files.length} assets…`);
  const session = await api(`/assets-session?account=${account.id}&name=${encodeURIComponent(workerName)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ manifest }),
  });

  let completion = session.jwt;
  const buckets = session.buckets || [];
  for (const [index, bucket] of buckets.entries()) {
    const form = new FormData();
    for (const hash of bucket) form.append(hash, byHash.get(hash));
    onStatus(`Uploading assets (${index + 1}/${buckets.length})…`);
    const res = await fetch(`${RELAY}/assets-upload?account=${account.id}`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.jwt}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      const detail = (data.errors || []).map((entry) => entry.message).join("; ");
      throw new Error(detail || data.error || `asset upload failed (${res.status})`);
    }
    if (data.result?.jwt) completion = data.result.jwt;
  }

  await uploadScript(account, workerName, {
    main_module: "worker.js",
    compatibility_date: COMPAT_DATE,
    assets: { jwt: completion },
    bindings: [{ type: "assets", name: "ASSETS" }],
  }, ASSETS_WORKER);
}

// Every file is already a blob in /blossom, so the published Worker only needs the
// path -> hash map. Re-publishing an edited page therefore uploads one blob and one
// few-kilobyte script, and the site reads the rest from the edge cache.
//
// The site has an identity of its own: the sha256 of that map. It is stored as a blob
// like everything else, which makes "has this exact site been published already?" a
// single HEAD -- the difference between a publish that costs one request and one that
// costs a request per file.
//
// `tree` is the whole site as { path: { sha256, size, type } }, which a caller can produce
// without reading every file: a republish only fetches the pages whose ETag moved and
// takes the rest of the hashes from its own record. `load` becomes the fallback for a blob
// the server has lost -- the bytes are still reachable at their path.
async function deployManifest({ site, tree, store, account, workerName, onStatus, onLog, commit = null, load, fallback = null, target = "worker", pointer = "" }) {
  const server = `${location.origin}/blossom`;

  const manifestInput = tree
    ? Object.entries(tree).map(([path, entry]) => ({ path, ...entry }))
    : site;
  const manifest = buildManifest(manifestInput, { commit });
  const treeJson = manifestTree(manifest.files);
  const cid = await sha256Hex(treeJson);
  manifest.cid = cid;

  // `GET /blossom/<cid>` returns the tree itself, so a published site is not just a
  // script: its index is addressable and can be read back by anything that has the CID.
  const treeBytes = new TextEncoder().encode(treeJson);
  await store.set("/.wiki3/site.json", treeBytes, "application/json");

  const hashes = new Map();
  for (const file of site) hashes.set(file.hash, { size: file.data.length, type: file.type });
  // Every hash the site references, whether or not those bytes are in hand: the server
  // may already have them, and asking is one request.
  for (const entry of Object.values(manifest.files)) {
    if (!hashes.has(entry.sha256)) hashes.set(entry.sha256, { size: entry.size, type: entry.type });
  }
  hashes.set(cid, { size: treeBytes.length, type: "application/json" });

  const stored = await fetch(`${server}/${cid}`, { method: "HEAD" })
    .then((response) => response.ok).catch(() => false);

  let result = { uploaded: 0, present: hashes.size - 1, failures: [] };
  if (stored) {
    onStatus("Nothing new — this exact site is already stored.");
    onLog?.(`site ${cid.slice(0, 12)} already stored; skipped ${hashes.size} blob check(s)`);
  } else {
    onStatus("Uploading blobs…");
    // No lock: the write credential is the Cloudflare session, so the same account can
    // keep publishing from any browser.
    result = await backup({ store, server, hashes, load });
    if (result.failures.length) {
      throw new Error(`blob upload failed for ${result.failures.length} file(s): ${result.failures[0][1]}`);
    }
  }

  const count = Object.keys(manifest.files).length;

  // Publishing to the site is not a deployment: the pages are already blobs, so all that
  // is left is to tell this origin which tree is live. That is one small PUT, and it is
  // authorised by the Cloudflare account that owns the site -- the only account that may
  // change it.
  if (target === "site") {
    // Cloudflare if this tab has a session, otherwise the Nostr key -- which is the only
    // credential a site without an OAuth client has, and the one a self-hosted site is
    // usually locked to. Both arrive as an `authorization` header the Worker verifies.
    const credential = await writeCredential("publish");
    onStatus(
      credential.via === "ticket"
        ? `Making ${count} file(s) live…`
        : `Making ${count} file(s) live, signed by ${credential.npub}…`,
    );
    // Whichever site this is being pointed at: the draft (the host the editor runs on) or
    // the published one, named explicitly because that is where the drive is.
    const pointerQuery = pointer === "prod" || pointer === "draft" ? `?site=${pointer}` : "";
    const response = await fetch(`${location.origin}/site/current${pointerQuery}`, {
      method: "PUT",
      headers: { authorization: credential.header, "content-type": "application/json" },
      body: JSON.stringify({ cid }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const hint =
        credential.via === "nostr" && response.status === 403
          ? ` Add ${credential.npub} to SITE_PUBLISHERS on the Worker, or sign in with Cloudflare.`
          : "";
      throw new Error((data.message || `the site refused the publish (${response.status})`) + hint);
    }
    onLog?.(`site now serves ${cid.slice(0, 12)} (${count} path(s), ${result.uploaded} uploaded)`);
    return {
      mode: "site",
      uploaded: result.uploaded,
      present: result.present,
      manifest,
      cid,
      total: count,
      url: location.origin,
    };
  }

  // The published reader is a Worker, and a Worker may not fetch another Worker on its
  // own zone (error 1042). So it reads blobs from the bucket's public URL instead.
  const info = await fetch(server, { headers: { accept: "application/json" } })
    .then((response) => (response.ok ? response.json() : {})).catch(() => ({}));
  const blobs = info.blobs;
  if (!blobs) {
    throw new Error("no public blob URL is configured (BLOB_PUBLIC_URL), so a published Worker could not read the blobs");
  }

  onStatus(`Publishing ${count} file(s)…`);
  await uploadScript(
    account,
    workerName,
    { main_module: "worker.js", compatibility_date: COMPAT_DATE },
    readerSource({ manifest, blobs, fallback }),
  );
  onLog?.(`manifest: ${count} path(s), ${hashes.size} blob(s), ${result.uploaded} uploaded`);
  return { mode: "manifest", uploaded: result.uploaded, present: result.present, manifest, cid, total: count };
}

// Attach the published Worker to a hostname. Cloudflare needs the zone id, and the zone
// has to be in this account; subdomains live *in* the zone, so the zone is its own field.
async function attachDomain(account, workerName, hostname, zoneName) {
  const zones = await api(`/zone?name=${encodeURIComponent(zoneName)}`);
  const zone = (zones || [])[0];
  if (!zone) throw new Error(`zone "${zoneName}" is not in this Cloudflare account`);
  await api(
    `/worker-domain?account=${account.id}&name=${encodeURIComponent(workerName)}` +
    `&hostname=${encodeURIComponent(hostname)}&zone=${zone.id}`,
    { method: "PUT" },
  );
  return `https://${hostname}`;
}

async function pickAccount({ accountId, onLog }) {
  const accounts = await listAccounts();
  if (accounts.length) {
    const chosen = accountId ? accounts.find((entry) => entry.id === accountId) : accounts[0];
    if (chosen) return { id: chosen.id, name: chosen.name || chosen.id };
    onLog?.(`saved account ${accountId} is not in this token's account list; using ${accounts[0].id}`);
    return { id: accounts[0].id, name: accounts[0].name || accounts[0].id };
  }
  // Account-scoped tokens cannot call GET /accounts, so a stored id is the only answer.
  if (accountId) return { id: accountId, name: accountId };
  throw new Error("No Cloudflare account is available for this token — set the Account ID in /wiki3/setup.");
}

/**
 * Publish files and return where they landed.
 *
 * files:  [{ path, text | base64 | data, type? }]
 * options: { title, workerName, accountId, clientId, domain, zone, store }
 */
export async function publishSite({ files, options = {}, onStatus = () => {}, onLog = () => {} } = {}) {
  // Either the bytes or the tree: a republish of an unchanged site knows every hash and
  // has no reason to hold any of the bytes.
  if (!files?.length && !options.tree) {
    throw new Error("There is nothing to publish — the page produced no files.");
  }

  const config = await loadConfig();
  const clientId = options.clientId || config.clientId;
  // "site" updates this origin's own content; "worker" deploys a copy to the account.
  const target = options.target === "site" ? "site" : "worker";
  // An explicit name is taken as given; only a name derived from a title is prefixed.
  const workerName = options.workerName
    ? workerNameFrom(options.workerName)
    : workerNameFor(options.title || config.workerName);
  const zone = (options.zone || config.zone || "wiki3.dev").toLowerCase();
  const domain = (options.domain || config.domain || "").toLowerCase();

  // Authorize before doing any work: consent is the one step that can be abandoned, and
  // failing after a slow upload would waste it.
  await ensureSession({ clientId, scopes: config.scopes || DEFAULT_SCOPES, onStatus });
  const account = await pickAccount({ accountId: options.accountId || config.accountId, onLog });

  // `options.store` is the caller's store when it has one (the control page publishes
  // the site it mounted); otherwise a session-only store, so publishing a page never
  // rewrites the site store's `/index.html`.
  const store = options.store || memoryStore();

  onStatus(`Storing ${files.length} file(s)…`);
  const site = [];
  for (const file of files) {
    const path = String(file.path).startsWith("/") ? file.path : `/${file.path}`;
    const data = toBytes(file);
    const type = file.type || typeOf(path);
    const hash = await store.set(path, data, type);
    site.push({ path, type, data, hash });
  }
  await store.settled();

  // A tree may name files whose bytes the caller did not send, so a hash the store does
  // not have can still be fetched -- by path, at the origin the site is served from.
  //
  // Files the caller holds come first, and an alias never claims a hash: `/index.html` and
  // `/wiki/index.html` are the same bytes, but fetching `/index.html` at an origin that has
  // not published yet returns the app shell, i.e. different bytes under the same name.
  const pathByHash = new Map();
  for (const file of site) pathByHash.set(file.hash, file.path);
  for (const [path, entry] of Object.entries(options.tree || {})) {
    if (entry.alias) continue;
    if (!pathByHash.has(entry.sha256)) pathByHash.set(entry.sha256, path);
  }

  const load = options.loadFile
    ? async (hash) => {
        const local = await store.read(hash);
        if (local) return local;
        const path = pathByHash.get(hash);
        if (!path) return null;
        onLog?.(`re-reading ${path} — its blob is missing from the store`);
        const data = await options.loadFile(path);
        if (data) await store.set(path, data, typeOf(path));
        return data;
      }
    : undefined;

  const bytes = site.reduce((total, file) => total + file.data.length, 0);
  let published;
  try {
    published = await deployManifest({
      site,
      tree: options.tree || null,
      store,
      account,
      workerName,
      onStatus,
      onLog,
      load,
      fallback: options.fallback || null,
      target,
      pointer: options.pointer || "",
    });
  } catch (error) {
    // Shipping the files inline is a way to get a Worker deployed without a blob store.
    // It is not a way to update this site: that would put a worker in the account and
    // leave the live site untouched, which is a worse outcome than an honest failure.
    if (target === "site") throw error;
    onLog?.(`manifest publish failed (${error.message}) — falling back to inline files`);
    onStatus(`Blob store unavailable (${error.message}) — shipping files instead…`);
    if (bytes <= INLINE_LIMIT) {
      onStatus(`Uploading ${site.length} file(s) to “${workerName}”…`);
      await uploadScript(account, workerName, { main_module: "worker.js", compatibility_date: COMPAT_DATE }, buildWorkerSource(site));
    } else {
      await deployAssets(site, account, workerName, onStatus);
    }
    published = { mode: "inline", uploaded: 0, present: 0 };
  }

  // Publishing to the site addresses that site; there is no worker to place and no
  // hostname to attach, and asking the API for a subdomain would be a wasted call.
  if (target === "site") {
    return {
      url: published.url,
      workerUrl: "",
      domain: "",
      domainError: "",
      workerName,
      account: account.name,
      mode: published.mode,
      cid: published.cid || "",
      files: published.total,
      blobs: new Set(Object.values(published.manifest?.files || {}).map((entry) => entry.sha256)).size,
      uploaded: published.uploaded,
      present: published.present,
    };
  }

  let workerUrl = "";
  try {
    const { subdomain } = await api(`/subdomain?account=${account.id}`);
    if (subdomain) workerUrl = `https://${workerName}.${subdomain}.workers.dev`;
  } catch (error) {
    onLog?.(`workers.dev URL unavailable: ${error.message || error}`);
  }

  let url = workerUrl;
  let domainError = "";
  if (domain) {
    try {
      onStatus(`Attaching ${domain}…`);
      url = await attachDomain(account, workerName, domain, zone);
    } catch (error) {
      // workers.dev still answers, so this is reported rather than fatal.
      domainError = String(error.message || error);
      onLog?.(`custom domain failed: ${domainError}`);
    }
  }

  return {
    url,
    workerUrl,
    domain: domain && !domainError ? domain : "",
    domainError,
    workerName,
    account: account.name,
    mode: published.mode,
    cid: published.cid || "",
    files: published.total || site.length,
    blobs: new Set(Object.values(published.manifest?.files || {}).map((entry) => entry.sha256)).size,
    uploaded: published.uploaded,
    present: published.present,
  };
}

/**
 * Notebooks and other files that live in the page's own store, published as they are.
 * `paths` limits the publish to those files -- a notebook publish should not ship the
 * whole content-addressed store, only the page it just rendered.
 */
export async function publishFromStore({ store, paths, options = {}, onStatus, onLog } = {}) {
  await store.settled();
  const files = [];
  for (const path of paths) {
    const file = await store.bytes(path);
    if (file) files.push({ path, data: file.bytes, type: file.type });
  }
  if (!files.length) throw new Error("Those files are not in the store, so there is nothing to publish.");
  return publishSite({ files, options, onStatus, onLog });
}

// The site's own store, for callers that write pages into it as they are rendered and
// publish from it later. One store per browser, so "what the site is" survives a reload
// without asking anyone -- and publishing is then an upload of what is already there.
export { openStore };
