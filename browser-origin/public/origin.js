// origin.js -- runs inside the browser tab and is the actual web server.
// The tab dials the configured relay, receives proxied HTTP requests, answers them
// from its own content-addressed store, and streams the responses back. No files ever
// touch a disk on any server.

import { openStore } from "./blobs.js";

const RELAY_URL = window.RELAY_URL || "ws://127.0.0.1:9222";

// ---- the site --------------------------------------------------------------
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8", ".wasm": "application/wasm",
};

// Blobs are OPFS files named by their SHA-256; the path index lives beside them, so
// a site survives a reload and identical files are stored once.
const store = await openStore();

// `demo` marks the built-in placeholder site, so real files can take over "/".
function put(path, data, type, { demo = false } = {}) {
  if (typeof data === "string") data = new TextEncoder().encode(data);
  const job = store.set(path, data, type || MIME[ext(path)] || "application/octet-stream", { demo });
  job.then(() => window.dispatchEvent(new Event("origin-files-changed"))).catch(() => {});
  return job;
}
const ext = (p) => { const m = p.match(/\.[^.]*$/); return m ? m[0].toLowerCase() : ""; };
// Real mounted files only; the demo placeholders are not part of the user's site.
function listFiles() {
  return store.paths();
}

// Everything needed to reproduce the site elsewhere (publish, export).
async function snapshot({ includeDemo = false } = {}) {
  return store.snapshot({ includeDemo });
}

async function storeStats() {
  return store.stats();
}

function blossomURIFor(path, hints) {
  return store.uriFor(path, hints);
}

// Mount a <input webkitdirectory> / drag-drop FileList. A picked folder is served
// at "/" with its own name stripped, the way a static host serves a folder.
function mountFiles(files) {
  const list = [...files];
  const roots = new Set(list.map((f) => (f.webkitRelativePath || "").split("/")[0]).filter(Boolean));
  const allNested = list.length > 0 && list.every((f) => (f.webkitRelativePath || "").includes("/"));
  // Everything came from one chosen folder: drop that folder name from the paths.
  const strip = roots.size === 1 && allNested ? roots.values().next().value + "/" : "";
  for (const f of list) {
    f.arrayBuffer().then((buf) => {
      const rel = "/" + (f.webkitRelativePath || f.name).slice(strip.length);
      put(rel, new Uint8Array(buf), f.type || MIME[ext(f.name)]);
      // A zero-byte file is legal but almost always a mistake (a symlink, or a file
      // that was still being written), and it would otherwise look fine until served.
      log(f.size === 0 ? `mounted ${rel} (EMPTY — 0 bytes)` : `mounted ${rel} (${f.size} B)`);
    });
  }
}

// Mount a plain list of files: what another app sends when it has already generated
// a site (JupyterLite rendering notebooks to HTML, say). Paths are absolute.
function mountBundle(files) {
  const clean = (path) => {
    const parts = String(path || "").split("/").filter((part) => part && part !== "." && part !== "..");
    return "/" + parts.join("/");
  };
  let count = 0;
  for (const file of files) {
    const path = clean(file.path);
    if (!path || path === "/") continue;
    let bytes;
    if (typeof file.text === "string") bytes = new TextEncoder().encode(file.text);
    else if (typeof file.base64 === "string") bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
    else if (file.bytes) bytes = new Uint8Array(file.bytes);
    else continue;
    put(path, bytes, file.type || MIME[ext(path)] || "application/octet-stream");
    count++;
  }
  log(`mounted ${count} file(s) from a bundle`);
  return count;
}

// Another app (wiki3.ai/JupyterLite) can hand its generated site over with
// postMessage({type:"wiki3-mount", files:[...]}) once the page is opened from it.
// `?allow=https://wiki3.ai` widens the sender list beyond this origin.
const ALLOWED_SENDERS = [
  location.origin,
  ...(new URLSearchParams(location.search).get("allow") || "").split(",").filter(Boolean),
];

// A window that opened us (wiki3.ai) waits for this before posting a bundle.
if (window.opener) {
  try { window.opener.postMessage({ type: "wiki3-ready", origin: location.origin }, "*"); } catch {}
}

window.addEventListener("message", (event) => {
  if (!ALLOWED_SENDERS.includes(event.origin)) return;
  const message = event.data || {};
  if (message.type !== "wiki3-mount") return;
  const count = mountBundle(Array.isArray(message.files) ? message.files : []);
  event.source?.postMessage(
    { type: "wiki3-mount-done", id: message.id, count, files: listFiles(), stats: undefined },
    event.origin,
  );
});

// ---- request handling ------------------------------------------------------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const normalizeDir = (p) => (p === "/" ? "/" : p.replace(/\/+$/, "") || "/");
const hasMounted = () => store.list().some((entry) => !entry.demo);

// Immediate children of a directory, ignoring the built-in demo placeholder.
function childrenOf(dir) {
  const prefix = dir === "/" ? "/" : dir + "/";
  const files = [], dirs = new Set();
  for (const { path: p, demo } of store.list()) {
    if (demo || !p.startsWith(prefix)) continue;
    const rest = p.slice(prefix.length);
    if (!rest) continue;
    const slash = rest.indexOf("/");
    if (slash === -1) files.push(rest); else dirs.add(rest.slice(0, slash));
  }
  return { files: files.sort(), dirs: [...dirs].sort() };
}

// A directory without an index.html is browsable instead of 404.
function listingFor(dir) {
  const { files, dirs } = childrenOf(dir);
  if (!files.length && !dirs.length) return null;
  const base = dir === "/" ? "/" : dir + "/";
  const rows = [
    ...dirs.map((d) => `<li>📁 <a href="${base}${encodeURIComponent(d)}/">${esc(d)}/</a></li>`),
    ...files.map((f) => `<li>📄 <a href="${base}${encodeURIComponent(f)}">${esc(f)}</a></li>`),
  ].join("\n");
  const up = dir === "/" ? "" : '<li>↩︎ <a href="../">../</a></li>';
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${dir === "/" ? "Files" : esc(dir)}</title>
<style>body{font-family:system-ui;margin:2rem;line-height:1.9}ul{list-style:none;padding:0}
a{color:#176b4a}footer{margin-top:2rem;color:#697469;font-size:.85rem}</style></head>
<body><h1>${dir === "/" ? "Files" : esc(dir)}</h1><ul>${up}${rows}</ul>
<footer>Served live from an open browser tab.</footer></body></html>`;
}

function respond(status, type, body) {
  return {
    status,
    headers: { "content-type": type, "cache-control": "no-cache", "x-served-by": "browser-tab" },
    body_b64: b64(body),
  };
}

async function handleRequest(req) {
  const url = new URL(req.url, "http://tunnel.local");
  const path = decodeURIComponent(url.pathname);
  const isDir = path.endsWith("/") || !ext(path);
  const dir = normalizeDir(path);
  const indexPath = dir === "/" ? "/index.html" : dir + "/index.html";
  let file = await store.bytes(isDir ? indexPath : path);
  // The demo page yields "/" to the mounted files once there are any.
  if (file?.demo && hasMounted()) file = null;
  if (!file && isDir) {
    const html = listingFor(dir);
    if (html) {
      log(`${req.method} ${dir} -> 200 (index)`);
      return respond(200, "text/html; charset=utf-8", html);
    }
  }
  if (!file) return respond(404, "text/plain; charset=utf-8", "404 not found: " + path);
  const headers = {
    "content-type": file.type,
    "cache-control": "no-cache",
    "x-served-by": "browser-tab",
  };
  log(`${req.method} ${path} -> 200 (${file.bytes.length} B)`);
  return { status: 200, headers, body_b64: b64(file.bytes) };
}

function b64(u8) {
  if (typeof u8 === "string") u8 = new TextEncoder().encode(u8);
  let s = ""; const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk)
    s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  return btoa(s);
}

// ---- relay connection ------------------------------------------------------
let ws, reconnectDelay = 500;
function connect() {
  ws = new WebSocket(RELAY_URL);
  ws.onopen = () => { reconnectDelay = 500; setStatus("connected"); log("connected to relay"); };
  ws.onclose = () => { setStatus("disconnected"); setTimeout(connect, reconnectDelay); };
  ws.onerror = ws.onclose;
  ws.onmessage = async (ev) => {
    const req = JSON.parse(ev.data);
    let res;
    try { res = await handleRequest(req); }
    catch (e) { res = { status: 500, headers: {}, body_b64: b64(String(e)) }; }
    ws.send(JSON.stringify({ id: req.id, ...res }));
  };
}

// ---- tiny UI ----------------------------------------------------------------
const $ = (id) => document.getElementById(id);
function setStatus(s) { const el = $("status"); if (el) el.textContent = s; }
function log(m) { const el = $("log"); if (el) el.value = `[${new Date().toLocaleTimeString()}] ${m}\n` + el.value; }

// Opening OPFS is a top-level await, which does not hold back DOMContentLoaded, so
// the listener has to cope with the event having already fired.
function boot() {
  connect();
  $("files")?.addEventListener("change", (e) => mountFiles(e.target.files));
  document.body.addEventListener("dragover", (e) => e.preventDefault());
  document.body.addEventListener("drop", (e) => { e.preventDefault(); mountFiles(e.dataTransfer.files); });
}

if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", boot);
else boot();

export { put, mountFiles, mountBundle, listFiles, snapshot, storeStats, blossomURIFor, handleRequest, store };
