// publish.js -- one click to publish the mounted site to the user's own
// Cloudflare account. Credentials are a short-lived OAuth access token obtained
// with Authorization Code + PKCE (public client, no secret in the page).
//
// The token exchange and the Worker upload go through worker.js under /host/api/:
// api.cloudflare.com sends no CORS headers, so the same-origin Worker relays them.

import { snapshot, storeStats, store } from "./origin.js";
import { backup } from "./blossom.js";
import { buildManifest, readerSource } from "./manifest.js";
import { commitSite, isPublishable, syncRepo } from "./gitrepo.js";

const AUTH_URL = "https://dash.cloudflare.com/oauth2/auth";
const RELAY = "/host/api";
const STORE = "wiki3.publish";
const COMPAT_DATE = "2026-11-01";

// Space-delimited, and must be a subset of the client's registered scopes.
// Cloudflare's consent page lists the scopes from this authorization request —
// omitting it produces "0 total permissions" and a disabled Authorize button.
const DEFAULT_SCOPES = "workers-scripts.write workers-scripts.read account-settings.read";

// Registered once by whoever deploys this page (Manage Account → OAuth clients).
// A public PKCE client has no secret, so the ID is safe to ship in the bundle.
// Visitors never see or set this — they only approve the consent screen.
const DEFAULT_CLIENT_ID = "";

// The access token lives in sessionStorage rather than localStorage: a reload in the
// same tab skips consent, but closing the tab drops it. It is dropped again on 401.
const TOKEN_KEY = "wiki3.publish.token";
let accessToken = sessionStorage.getItem(TOKEN_KEY) || null;
let pendingAuth = null;

// Above this, base64-inlining files would exceed the 3 MiB Free-plan script limit,
// so the static-assets upload API is used instead.
const INLINE_LIMIT = 1.5 * 1024 * 1024;

const $ = (id) => document.getElementById(id);
const isClientId = (s) => /^[0-9a-f]{32}$/i.test(s);
const queryClientId = () => new URLSearchParams(location.search).get("client_id") || "";
const config = () => ({
  clientId: $("client-id").value.trim() || queryClientId() || DEFAULT_CLIENT_ID,
  scopes: $("scopes").value.trim(),
  workerName: $("worker-name").value.trim() || "wiki3-site",
  // Optional: a hostname to serve the site on, inside a zone of this account.
  domain: $("site-domain")?.value.trim().toLowerCase() || "",
  zone: $("site-zone")?.value.trim().toLowerCase() || "wiki3.dev",
});
// The assets layer serves oauth-callback.html at the extensionless path
// (a request for the .html name gets a 307), so this is the URL to register.
const redirectUri = () => location.origin + "/host/oauth-callback";

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

async function s256(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return b64url(digest);
}

function setStatus(text, isError = false, link) {
  const el = $("publish-status");
  el.replaceChildren();
  el.append(text);
  if (link) {
    const a = document.createElement("a");
    a.href = link.href;
    a.textContent = link.label;
    a.target = "_blank";
    a.rel = "noopener";
    el.append(" ", a);
  }
  el.dataset.state = isError ? "error" : "ok";
}

async function exchangeCode({ code, verifier }) {
  const { clientId } = config();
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
  sessionStorage.setItem(TOKEN_KEY, data.access_token);
  return data.access_token;
}

// Opens the consent popup and resolves when the callback page posts the code back.
async function authorize() {
  const cfg = config();
  if (!cfg.clientId) {
    throw new Error("This deployment has no OAuth client configured yet (a one-time publisher step).");
  }
  if (!isClientId(cfg.clientId)) {
    throw new Error(
      `"${cfg.clientId}" is not a client ID — it should be 32 hex characters. ` +
      "Copy it from Manage Account → OAuth clients, or load it from /host/setup.",
    );
  }

  const verifier = b64url(randomBytes(48));
  const state = b64url(randomBytes(16));
  const params = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: redirectUri(),
    state,
    scope: cfg.scopes || DEFAULT_SCOPES,
    code_challenge: await s256(verifier),
    code_challenge_method: "S256",
  });

  const popup = window.open(
    `${AUTH_URL}?${params.toString().replace(/\+/g, "%20")}`,
    "wiki3-cloudflare-oauth",
    "width=520,height=700",
  );
  if (!popup) throw new Error("The consent popup was blocked. Allow popups for this site and retry.");
  setStatus("Waiting for Cloudflare consent in the popup…");

  return new Promise((resolve, reject) => {
    // Cloudflare answers a bad client_id by redirecting to /oauth/error, which may
    // render as "Page not found". Detect the closed popup so Publish recovers.
    const watch = setInterval(() => {
      if (!popup.closed || !pendingAuth) return;
      clearInterval(watch);
      pendingAuth = null;
      reject(new Error(
        "The sign-in window closed before Cloudflare finished. If it showed an error " +
        "page, this client ID no longer exists — open publisher setup and list the existing clients.",
      ));
    }, 500);
    pendingAuth = { verifier, state, resolve, reject, watch };
  });
}

window.addEventListener("message", async (event) => {
  if (event.origin !== location.origin || !pendingAuth) return;
  const msg = event.data || {};
  if (msg.type !== "wiki3-oauth") return;

  const { verifier, state, resolve, reject, watch } = pendingAuth;
  clearInterval(watch);
  pendingAuth = null;

  if (msg.error) return reject(new Error(msg.error_description || msg.error));
  if (msg.state !== state) return reject(new Error("OAuth state mismatch — start again."));

  try {
    accessToken = await exchangeCode({ code: msg.code, verifier });
    resolve(accessToken);
  } catch (e) {
    reject(e);
  }
});

// Cloudflare API call through the relay; the token never goes to a third party
// (the relay is this same Worker, which forwards and stores nothing).
function forgetToken() {
  accessToken = null;
  sessionStorage.removeItem(TOKEN_KEY);
}

async function api(path, init = {}) {
  const res = await fetch(RELAY + path, {
    ...init,
    headers: { ...(init.headers || {}), authorization: `Bearer ${accessToken}` },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    forgetToken();
    throw new Error("The authorization expired — select Publish again to re-authorize.");
  }
  const detail = (data.errors || []).map((e) => e.message).join("; ");
  if (!res.ok || data.success === false) throw new Error(detail || data.error || `API error ${res.status}`);
  return data.result;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function toBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    out += B64[a >> 2] + B64[((a & 3) << 4) | ((b || 0) >> 4)];
    out += b === undefined ? "=" : B64[((b & 15) << 2) | ((c || 0) >> 6)];
    out += c === undefined ? "=" : B64[c & 63];
  }
  return out;
}

// A standalone Worker with the files inlined. Avoids the separate assets upload
// API, so publishing is a single PUT on the script endpoint.
export function buildWorkerSource(files) {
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
    const first = path.split("/").filter(Boolean)[0];
    if (first) top.add(path.split("/").filter(Boolean).length > 1 ? first + "/" : first);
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
      headers: { "content-type": hit.type, "cache-control": "no-cache", "x-published-by": "wiki3-browser-origin", "x-published-at": PUBLISHED_AT },
    });
  },
};
`;
}

// Serves everything from the static-assets binding instead of inlining files.
const ASSETS_WORKER = `export default { fetch(request, env) { return env.ASSETS.fetch(request); } };`;

const extensionOf = (path) => {
  const match = path.match(/\.([^./]+)$/);
  return match ? match[1] : "";
};

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Account-scoped tokens cannot call GET /accounts; /host/setup stores the account
// for that case, and the picker only appears when there is more than one.
async function pickAccount() {
  const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
  let accounts = [];
  try {
    accounts = await api("/accounts");
  } catch {
    accounts = [];
  }

  const select = $("account");
  select.replaceChildren();
  for (const account of accounts) {
    const option = document.createElement("option");
    option.value = account.id;
    option.textContent = account.name || account.id;
    select.append(option);
  }
  select.hidden = accounts.length < 2;

  if (!accounts.length) {
    if (!saved.accountId) throw new Error("No account available for this token — set the Account ID in /host/setup.");
    return { id: saved.accountId, name: saved.accountId };
  }
  if (saved.accountId) select.value = saved.accountId;
  const chosen = select.selectedOptions[0];
  return { id: select.value, name: chosen ? chosen.textContent : select.value };
}

async function uploadScript(account, workerName, metadata, source) {
  const form = new FormData();
  form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
  form.append("worker.js", new Blob([source], { type: "application/javascript+module" }), "worker.js");
  await api(`/deploy?account=${account.id}&name=${encodeURIComponent(workerName)}`, { method: "PUT", body: form });

  // A raw script upload creates the version but leaves workers.dev unrouted, which
  // surfaces as `error code: 1042`. Wrangler enables it with this extra call.
  await api(`/enable-subdomain?account=${account.id}&name=${encodeURIComponent(workerName)}`, { method: "POST" });
}

async function deployAssets(files, account, workerName) {
  const manifest = {};
  const byHash = new Map();
  for (const file of files) {
    const b64 = toBase64(file.data);
    // Cloudflare hashes the base64 content plus the extension, truncated to 32 hex.
    const hash = (await sha256Hex(b64 + extensionOf(file.path))).slice(0, 32);
    manifest[file.path] = { hash, size: file.data.length };
    byHash.set(hash, b64);
  }

  setStatus(`Registering ${files.length} assets…`);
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
    setStatus(`Uploading assets (${index + 1}/${buckets.length})…`);
    const res = await fetch(`${RELAY}/assets-upload?account=${account.id}`, {
      method: "POST",
      headers: { authorization: `Bearer ${session.jwt}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      const detail = (data.errors || []).map((e) => e.message).join("; ");
      throw new Error(detail || data.error || `asset upload failed (${res.status})`);
    }
    if (data.result && data.result.jwt) completion = data.result.jwt;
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
async function deployManifest(files, account, workerName) {
  const server = `${location.origin}/blossom`;
  // The repo tracks the site, not the tooling: .git internals and OS droppings stay out.
  const site = files.filter((file) => isPublishable(file.path));

  setStatus("Recording the commit…");
  let commit = null;
  let repo = null;
  try {
    commit = await commitSite({ files: site, message: `Publish ${new Date().toISOString()}` });
    // The repository travels as blobs too, so another browser can pull it by hash.
    const packed = await syncRepo();
    repo = { pack: packed.hash, head: commit.oid, objects: packed.pack.objects.length };
    log(`committed ${commit.oid.slice(0, 7)} (${commit.changed.length} change(s)), ${repo.objects} git object(s)`);
  } catch (error) {
    // A CDN outage should not stop a publish; the site just has no commit recorded.
    log(`no git commit: ${error.message || error}`);
  }

  setStatus("Uploading blobs…");
  // No lock: the write credential is the Cloudflare session, so the same account can
  // keep publishing from any browser.
  const result = await backup({ store, server });
  if (result.failures.length) {
    throw new Error(`blob upload failed for ${result.failures.length} file(s): ${result.failures[0][1]}`);
  }

  // The published reader is a Worker, and a Worker may not fetch another Worker on its
  // own zone (error 1042). So it reads blobs from the bucket's public URL instead.
  const info = await fetch(`${server}`, { headers: { accept: "application/json" } })
    .then((response) => response.json()).catch(() => ({}));
  const blobs = info.blobs;
  if (!blobs) {
    throw new Error("no public blob URL is configured (BLOB_PUBLIC_URL), so a published Worker could not read the blobs");
  }

  const manifest = buildManifest(site, { commit: commit?.oid ?? null, repo });
  setStatus(`Publishing ${site.length} file(s) as a manifest…`);
  await uploadScript(
    account,
    workerName,
    { main_module: "worker.js", compatibility_date: COMPAT_DATE },
    readerSource({ manifest, blobs }),
  );
  return { mode: "manifest", uploaded: result.uploaded, commit, manifest };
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

async function deploy() {
  const files = await snapshot();
  if (!files.length) throw new Error("Mount a folder first — there is nothing to publish.");
  const stats = await storeStats();

  const account = await pickAccount();
  const { workerName } = config();
  const bytes = files.reduce((total, file) => total + file.data.length, 0);

  // Preferred path: bytes live in the blob store, the Worker is just an index.
  let published;
  try {
    published = await deployManifest(files, account, workerName);
  } catch (error) {
    // A locked bucket or a missing blob store should not block publishing, so fall
    // back to shipping the files themselves.
    setStatus(`Blob store unavailable (${error.message}) — falling back to inline files…`);
    if (bytes <= INLINE_LIMIT) {
      setStatus(`Uploading ${files.length} file(s) to “${workerName}”…`);
      await uploadScript(
        account,
        workerName,
        { main_module: "worker.js", compatibility_date: COMPAT_DATE },
        buildWorkerSource(files),
      );
    } else {
      await deployAssets(files, account, workerName);
    }
    published = { mode: "inline" };
  }

  let url = "";
  const { domain, zone } = config();
  if (domain) {
    try {
      setStatus(`Attaching ${domain}…`);
      url = await attachDomain(account, workerName, domain, zone);
    } catch (error) {
      // workers.dev still works, so this is reported rather than fatal.
      log(`custom domain failed: ${error.message || error}`);
      setStatus(`Published, but ${domain} could not be attached: ${error.message || error}`, true);
    }
  }
  try {
    if (url) throw new Error("already have a URL");
    const { subdomain } = await api(`/subdomain?account=${account.id}`);
    if (subdomain) url = `https://${workerName}.${subdomain}.workers.dev`;
  } catch {
    // workers.dev may not be enabled, or a custom domain already answered; the link
    // below still works either way.
  }

  const result = $("publish-result");
  result.replaceChildren();
  if (url) {
    const link = document.createElement("a");
    link.href = url;
    link.textContent = url;
    link.target = "_blank";
    link.rel = "noopener";
    result.append(link);
  } else {
    const link = document.createElement("a");
    link.href = `https://dash.cloudflare.com/?to=/:account/workers-and-pages`;
    link.textContent = "Open Workers & Pages";
    link.target = "_blank";
    link.rel = "noopener";
    result.append(link);
  }
  setStatus(
    `Published to ${account.name || account.id} — ${stats.files} file(s), ${stats.blobs} unique blob(s)` +
    (published.mode === "manifest"
      ? `, ${published.uploaded} new blob upload(s)${published.commit ? `, commit ${published.commit.oid.slice(0, 7)}` : ""}.`
      : ", shipped as inline files."),
  );
}

// This module imports origin.js, which opens OPFS with a top-level await. That can
// finish after DOMContentLoaded has already fired, so wiring the UI from a
// DOMContentLoaded listener silently missed it and Publish did nothing.
function boot() {
  $("callback-url").textContent = redirectUri();
  const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
  $("client-id").value = queryClientId() || saved.clientId || DEFAULT_CLIENT_ID;
  if (saved.workerName) $("worker-name").value = saved.workerName;
  if (saved.domain && $("site-domain")) $("site-domain").value = saved.domain;
  if (saved.zone && $("site-zone")) $("site-zone").value = saved.zone;
  if (!config().clientId) {
    setStatus("Publisher setup pending: create the OAuth client once →", false, {
      href: "/host/setup",
      label: "Open publisher setup ↗",
    });
  } else if (!isClientId(config().clientId)) {
    setStatus(
      `Stored client ID "${config().clientId}" is not valid (32 hex characters).`,
      true,
      { href: "/host/setup", label: "Fix publisher setup ↗" },
    );
  }

  for (const id of ["client-id", "worker-name", "scopes", "site-domain", "site-zone"]) {
    $(id).addEventListener("change", () => {
      const { clientId, workerName, domain, zone } = config();
      // ids and hostnames only, never tokens
      localStorage.setItem(STORE, JSON.stringify({ clientId, workerName, domain, zone }));
    });
  }

  $("account").addEventListener("change", () => {
    const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
    localStorage.setItem(STORE, JSON.stringify({ ...saved, accountId: $("account").value }));
  });

  $("publish").addEventListener("click", async () => {
    const button = $("publish");
    button.disabled = true;
    try {
      if (!accessToken) accessToken = await authorize();
      await deploy();
    } catch (e) {
      const message = String(e.message || e);
      // Both "no client" and "bad client" are fixed by the same one-time page.
      const needsSetup = /client/i.test(message);
      setStatus(message, true, needsSetup ? { href: "/host/setup", label: "Open publisher setup ↗" } : undefined);
      accessToken = null;
    } finally {
      button.disabled = false;
    }
  });
}

if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", boot);
else boot();
