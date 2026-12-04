// Node check of public/manifest.js: the manifest itself, plus the generated reader
// Worker executed with stubbed fetch/caches so its routing and caching are real.
//
//   node test/manifest.mjs

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + detail}`);
  if (!ok) failures++;
};

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const enc = (text) => new TextEncoder().encode(text);
const hashOf = async (text) => hex(await crypto.subtle.digest("SHA-256", enc(text)));

const { buildManifest, readerSource } = await import("../public/manifest.js");

const index = await hashOf("<h1>hi</h1>");
const css = await hashOf("h1{color:red}");
const files = [
  { path: "/index.html", type: "text/html", data: enc("<h1>hi</h1>"), hash: index },
  { path: "/s.css", type: "text/css", data: enc("h1{color:red}"), hash: css },
  { path: "/broken.txt", type: "text/plain", data: enc("x"), hash: null },
];

const manifest = buildManifest(files, { publishedAt: "2026-01-01T00:00:00.000Z" });
check("manifest indexes hashed files only", Object.keys(manifest.files).length === 2, JSON.stringify(manifest.files));
check("manifest records size and type", manifest.files["/s.css"].size === 13 && manifest.files["/s.css"].type === "text/css");

const source = readerSource({ manifest, blobs: "https://example.test/blossom/" });
check("source is a module with a fetch handler", /export default\s*\{/.test(source) && /async fetch/.test(source));

// ---- run the generated Worker with stubbed platform globals -----------------
const fetched = [];
const stored = new Map();
const caches = {
  default: {
    async match(key) {
      const hit = stored.get(key.url);
      return hit ? new Response(hit.body, { status: 200 }) : undefined;
    },
    async put(key, response) {
      stored.set(key.url, { body: await response.text() });
    },
  },
};
const blobs = { [`https://example.test/blossom/${index}`]: "<h1>hi</h1>", [`https://example.test/blossom/${css}`]: "h1{color:red}" };
const fetchStub = async (request) => {
  const url = typeof request === "string" ? request : request.url;
  fetched.push(url);
  const body = blobs[url];
  return body === undefined ? new Response("nope", { status: 404 }) : new Response(body, { status: 200 });
};

globalThis.caches = caches;
globalThis.fetch = fetchStub;

const mod = await import(`data:text/javascript,${encodeURIComponent(source)}`);
const reader = mod.default;

const get = (path, method = "GET") => reader.fetch(new Request("https://site.test" + path, { method }));

const root = await get("/");
check("/ serves index.html", root.status === 200 && (await root.text()) === "<h1>hi</h1>");
check("content type comes from the manifest", root.headers.get("content-type") === "text/html");
check("published-at header is set", root.headers.get("x-published-at") === "2026-01-01T00:00:00.000Z");

const cssRes = await get("/s.css");
check("asset served", cssRes.status === 200 && (await cssRes.text()) === "h1{color:red}");
check("blob was fetched from the blob origin", fetched.includes(`https://example.test/blossom/${css}`));

const before = fetched.length;
await get("/s.css");
check("second request is served from cache", fetched.length === before, `${before} -> ${fetched.length}`);

check("missing path 404s", (await get("/nope.html")).status === 404);
check("HEAD returns no body", (await get("/", "HEAD")).status === 200 && (await get("/", "HEAD").then((r) => r.text())) === "");
check("POST is rejected", (await get("/", "POST")).status === 405);

const manifestRes = await get("/__manifest.json");
const dumped = await manifestRes.json();
check("__manifest.json exposes the index", dumped.files["/s.css"].sha256 === css);

const brokenBlobs = { ...blobs };
delete brokenBlobs[`https://example.test/blossom/${css}`];
globalThis.fetch = async (request) => {
  const url = typeof request === "string" ? request : request.url;
  return brokenBlobs[url] === undefined ? new Response("nope", { status: 404 }) : new Response(brokenBlobs[url], { status: 200 });
};
stored.clear();
const mod2 = await import(`data:text/javascript,${encodeURIComponent(source)}#again`);
check("missing blob reports 502", (await mod2.default.fetch(new Request("https://site.test/s.css"))).status === 502);

console.log(failures ? `${failures} failure(s)` : "all checks passed");
process.exit(failures ? 1 : 0);
