// origin.js -- runs inside the browser tab and is the actual web server.
// The tab dials the configured relay, receives proxied HTTP requests, answers
// them from an in-browser file map,
// and streams the responses back. No files ever touch a disk on any server.

const RELAY_URL = window.RELAY_URL || "ws://127.0.0.1:9222";

// ---- the site (in-memory filesystem) -------------------------------------
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8", ".wasm": "application/wasm",
};

const FS = new Map(); // path -> {data: Uint8Array, type: string, demo: boolean}

// `demo` marks the built-in placeholder site, so real files can take over "/".
function put(path, data, type, { demo = false } = {}) {
  if (typeof data === "string") data = new TextEncoder().encode(data);
  FS.set(path, { data, type: type || MIME[ext(path)] || "application/octet-stream", demo });
  window.dispatchEvent(new Event("origin-files-changed"));
}
const ext = (p) => { const m = p.match(/\.[^.]*$/); return m ? m[0].toLowerCase() : ""; };
// Real mounted files only; the demo placeholders are not part of the user's site.
function listFiles() {
  return [...FS.entries()].filter(([, entry]) => !entry.demo).map(([p]) => p).sort((a, b) => a.localeCompare(b));
}

// Everything needed to reproduce the site elsewhere (publish, export).
function snapshot({ includeDemo = false } = {}) {
  return [...FS.entries()]
    .filter(([, entry]) => includeDemo || !entry.demo)
    .map(([path, entry]) => ({ path, type: entry.type, data: entry.data }));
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
      log(`mounted ${rel} (${f.size} B)`);
    });
  }
}

// ---- request handling ------------------------------------------------------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const normalizeDir = (p) => (p === "/" ? "/" : p.replace(/\/+$/, "") || "/");
const hasMounted = () => [...FS.values()].some((f) => !f.demo);

// Immediate children of a directory, ignoring the built-in demo placeholder.
function childrenOf(dir) {
  const prefix = dir === "/" ? "/" : dir + "/";
  const files = [], dirs = new Set();
  for (const [p, entry] of FS) {
    if (entry.demo || !p.startsWith(prefix)) continue;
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
  let file = isDir ? FS.get(dir === "/" ? "/index.html" : dir + "/index.html") : FS.get(path);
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
  log(`${req.method} ${path} -> 200 (${file.data.length} B)`);
  return { status: 200, headers, body_b64: b64(file.data) };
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

window.addEventListener("DOMContentLoaded", () => {
  connect();
  $("files")?.addEventListener("change", (e) => mountFiles(e.target.files));
  document.body.addEventListener("dragover", (e) => e.preventDefault());
  document.body.addEventListener("drop", (e) => { e.preventDefault(); mountFiles(e.dataTransfer.files); });
});

export { put, mountFiles, listFiles, snapshot, handleRequest };
