// Runs the publish engine against a fake Cloudflare and a fake blob bucket.
//
//   node test/publish.mjs
//
// Everything below `publishSite` is stubbed at fetch level, so this exercises the part
// that matters and cannot be tested any other way without an account: building the tree,
// asking what the bucket is missing, uploading only that, and deploying a reader Worker.
// The three cases are the three shapes a publish takes:
//
//   1. first publish, files in hand            -> everything uploaded
//   2. republish, tree only, nothing changed   -> one HEAD, no uploads
//   3. republish, tree with one changed hash   -> one blob, and the bytes are fetched
//                                                 by path rather than held in advance

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + detail}`);
  if (!ok) failures++;
};

// ---- the fake world --------------------------------------------------------
const bucket = new Set();
const pointer = { cid: null };
let deployed = null;
let deployCount = 0;
let missingCalls = 0;
let uploads = 0;

const ORIGIN = "https://site.test";
globalThis.location = { origin: ORIGIN, pathname: "/wiki/map", search: "" };
globalThis.window = globalThis;
const session = new Map([["wiki3.publish.token", "fake-access-token"]]);
globalThis.sessionStorage = {
  getItem: (key) => (session.has(key) ? session.get(key) : null),
  setItem: (key, value) => session.set(key, String(value)),
  removeItem: (key) => session.delete(key),
};
const local = new Map();
globalThis.localStorage = {
  getItem: (key) => (local.has(key) ? local.get(key) : null),
  setItem: (key, value) => local.set(key, String(value)),
  removeItem: (key) => local.delete(key),
};

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const sha256 = async (bytes) => {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
};

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input), ORIGIN);
  const method = String(init.method || "GET").toUpperCase();
  const path = url.pathname;

  if (path === "/blossom" || path === "/blossom/") {
    return json({ server: "fake", blobs: "https://blobs.test" });
  }
  if (path === "/blossom/missing") {
    missingCalls++;
    const hashes = JSON.parse(init.body).hashes;
    return json({ missing: hashes.filter((hash) => !bucket.has(hash)), checked: hashes.length });
  }
  if (path === "/blossom/ticket") {
    return json({ ticket: "fake-ticket", expires: Math.floor(Date.now() / 1000) + 3600 });
  }
  if (path === "/blossom/upload" && method === "PUT") {
    uploads++;
    bucket.add(await sha256(new Uint8Array(init.body)));
    return json({ url: "fake" });
  }
  if (path.startsWith("/blossom/") && method === "HEAD") {
    const hash = path.split("/").pop();
    return new Response(null, { status: bucket.has(hash) ? 200 : 404 });
  }
  if (path === "/host/api/accounts") {
    return json({ success: true, result: [{ id: "a".repeat(32), name: "Test account" }] });
  }
  if (path === "/host/api/subdomain") {
    return json({ success: true, result: { subdomain: "jim-2ad" } });
  }
  if (path === "/site/current" && method === "PUT") {
    const body = JSON.parse(init.body);
    pointer.cid = body.cid;
    return json({ cid: body.cid });
  }
  if (path === "/host/api/deploy" && method === "PUT") {
    deployCount++;
    const form = init.body;
    deployed = await (form.get("worker.js") || form.get("body") || new Blob([""])).text?.();
    return json({ success: true, result: { id: "script" } });
  }
  if (path === "/host/api/enable-subdomain") {
    return json({ success: true, result: {} });
  }
  throw new Error(`unexpected request: ${method} ${path}`);
};

// ---- the site --------------------------------------------------------------
const encoder = new TextEncoder();
const page = '<!doctype html><h1>map</h1>';
const notebook = '{"cells":[]}';

const files = [
  { path: "/wiki/map.html", type: "text/html; charset=utf-8", text: page },
  { path: "/files/map.ipynb", type: "application/json", text: notebook },
];

const readTree = (entries) => {
  const tree = {};
  for (const entry of entries) tree[entry.path] = { sha256: entry.sha256, size: entry.size, type: entry.type };
  return tree;
};

const treeFor = async (entries) =>
  readTree(await Promise.all(entries.map(async (entry) => {
    const bytes = encoder.encode(entry.text);
    return { ...entry, size: bytes.length, sha256: await sha256(bytes) };
  })));

const engine = await import("../public/engine.js");

const quiet = { onStatus: () => {}, onLog: () => {} };

// 1. First publish: the caller has the bytes.
const first = await engine.publishSite({ files, options: { workerName: "wiki3-test" }, ...quiet });
check("first publish reports a URL", first.url === "https://wiki3-test.jim-2ad.workers.dev", first.url);
check("first publish uploaded every blob plus the tree", first.uploaded === 3, String(first.uploaded));
check("first publish has a CID", /^[0-9a-f]{64}$/.test(first.cid), first.cid);
check("the reader Worker is built", typeof deployed === "string" && deployed.includes("x-site-cid"),
  String(deployed).slice(0, 60));
check("the tree is stored as a blob", bucket.has(first.cid));

// 2. Republish with nothing changed: a tree and no bytes at all.
const before = { uploads, deployCount, missingCalls };
const tree = await treeFor(files);
const second = await engine.publishSite({ files: [], options: { workerName: "wiki3-test", tree }, ...quiet });
check("an unchanged republish uploads nothing", second.uploaded === 0 && uploads === before.uploads,
  `uploaded=${second.uploaded}`);
check("an unchanged republish asks the bucket nothing", missingCalls === before.missingCalls,
  `missing calls ${missingCalls - before.missingCalls}`);
check("an unchanged republish keeps the same CID", second.cid === first.cid);

// 3. One page changed: the tree knows the hash, the caller fetches the bytes by path.
const changedPage = '<!doctype html><h1>map, edited</h1>';
const edited = [
  { path: "/wiki/map.html", type: "text/html; charset=utf-8", text: changedPage },
  files[1],
];
const editedTree = await treeFor(edited);
const loaded = [];
const third = await engine.publishSite({
  files: [],
  options: {
    workerName: "wiki3-test",
    tree: editedTree,
    loadFile: async (path) => {
      loaded.push(path);
      const entry = edited.find((file) => file.path === path);
      return entry ? encoder.encode(entry.text) : null;
    },
  },
  ...quiet,
});
// Two blobs, not one: the page, and the tree that now names it. Everything else in the
// site is already in the bucket and is not touched.
check("one edited page uploads the page and its new tree", third.uploaded === 2, String(third.uploaded));
check("the bytes came from the path, not from memory", loaded.includes("/wiki/map.html"), JSON.stringify(loaded));
check("the edited page uploads a different blob", bucket.has(editedTree["/wiki/map.html"].sha256));
check("the CID moves when a page changes", third.cid !== first.cid);

// 4. A tree with an alias: `/index.html` is the same bytes as `/wiki/map.html`. The
// publisher must not try to read `/index.html` from the origin to satisfy it -- that path
// is the app shell until something is published, i.e. different bytes under that name.
const aliased = { ...editedTree, "/index.html": { ...editedTree["/wiki/map.html"], alias: true } };
const aliasLoaded = [];
const deploysBefore = deployCount;
const fourth = await engine.publishSite({
  files: [],
  options: {
    workerName: "wiki3-test",
    target: "site",
    tree: aliased,
    loadFile: async (path) => {
      aliasLoaded.push(path);
      return null;
    },
  },
  ...quiet,
});
check("an alias never claims a hash to load", !aliasLoaded.includes("/index.html"), JSON.stringify(aliasLoaded));
check("publishing to the site does not deploy a Worker", deployCount === deploysBefore,
  `deploys went ${deploysBefore} -> ${deployCount}`);
check("publishing to the site reports the site's own URL", fourth.url === "https://site.test", fourth.url);

console.log(failures ? `${failures} failure(s)` : "all checks passed");
process.exit(failures ? 1 : 0);
