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

const FS = new Map(); // path -> {data: Uint8Array, type: string}

function put(path, data, type) {
  if (typeof data === "string") data = new TextEncoder().encode(data);
  FS.set(path, { data, type: type || MIME[ext(path)] || "application/octet-stream" });
  window.dispatchEvent(new Event("origin-files-changed"));
}
const ext = (p) => { const m = p.match(/\.[^.]*$/); return m ? m[0].toLowerCase() : ""; };
function listFiles() { return [...FS.keys()].sort((a, b) => a.localeCompare(b)); }

// mount a <input webkitdirectory> / drag-drop FileList
function mountFiles(files) {
  for (const f of files) {
    f.arrayBuffer().then((buf) => {
      const rel = "/" + (f.webkitRelativePath || f.name);
      put(rel, new Uint8Array(buf), f.type || MIME[ext(f.name)]);
      log(`mounted ${rel} (${f.size} B)`);
    });
  }
}

// ---- request handling ------------------------------------------------------
async function handleRequest(req) {
  const url = new URL(req.url, "http://tunnel.local");
  let path = decodeURIComponent(url.pathname);
  if (path.endsWith("/")) path += "index.html";
  let file = FS.get(path);
  if (!file && !ext(path)) file = FS.get(path.replace(/\/*$/, "") + "/index.html"); // dir -> index
  if (!file) return { status: 404, headers: { "content-type": "text/plain" }, body_b64: b64("404 not found: " + path) };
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

export { put, mountFiles, listFiles };
