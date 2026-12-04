// End-to-end check of "the site serves its own published content".
//
//   SITE_PUBLISHERS="nostr:<pubkey of the key below>" npx wrangler dev --local --port 8799
//   node test/site-content.mjs http://127.0.0.1:8799
//
// Uploads a page and its notebook as blobs, writes the tree, points the site at it, and
// checks that the path now serves the published bytes rather than the deployed asset --
// then that a different identity cannot move the pointer. The key is fixed so the same
// pubkey can be put in the Worker's environment from a shell.
import { finalizeEvent, getPublicKey } from "nostr-tools/pure";

const BASE = (process.argv[2] || "http://127.0.0.1:8799").replace(/\/$/, "");
const SERVER = new URL(BASE);

// A throwaway key, so the test and the Worker agree without passing secrets around.
const SECRET = Uint8Array.from(Array.from({ length: 32 }, (_, index) => (index * 7 + 11) % 256));
const OTHER = Uint8Array.from(Array.from({ length: 32 }, (_, index) => (index * 13 + 5) % 256));

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + detail}`);
  if (!ok) failures++;
};

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (bytes) => hex(await crypto.subtle.digest("SHA-256", bytes));
const base64url = (text) => btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

function signed(secret, { action = "upload", hash, expiresIn = 300 } = {}) {
  const tags = [["t", action], ["expiration", String(Math.floor(Date.now() / 1000) + expiresIn)]];
  if (hash) tags.push(["x", hash]);
  tags.push(["server", SERVER.hostname]);
  const event = finalizeEvent({
    kind: 24242,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: action === "upload" ? "Upload" : "Delete",
  }, secret);
  return `Nostr ${base64url(JSON.stringify(event))}`;
}

const upload = async (secret, bytes, type) => {
  const hash = await sha256(bytes);
  const response = await fetch(`${BASE}/blossom/upload`, {
    method: "PUT",
    headers: { authorization: signed(secret, { hash }), "content-type": type },
    body: bytes,
  });
  return { hash, status: response.status };
};

// ---- the content -----------------------------------------------------------
const encoder = new TextEncoder();
const pageBytes = encoder.encode("<!doctype html><h1>published, not deployed</h1>");
const notebookBytes = encoder.encode('{"cells":[]}');

const page = await upload(SECRET, pageBytes, "text/html; charset=utf-8");
const notebook = await upload(SECRET, notebookBytes, "application/json");
check("blobs upload with the site key", page.status === 200 && notebook.status === 200, `${page.status}/${notebook.status}`);

const indexBytes = encoder.encode('<!doctype html><h1>wiki index</h1><a href="site-test">a page</a>');
const index = await upload(SECRET, indexBytes, "text/html; charset=utf-8");

const tree = {
  "/wiki/index.html": { sha256: index.hash, size: indexBytes.length, type: "text/html; charset=utf-8" },
  "/wiki/site-test.html": { sha256: page.hash, size: pageBytes.length, type: "text/html; charset=utf-8" },
  "/files/site-test.ipynb": { sha256: notebook.hash, size: notebookBytes.length, type: "application/json" },
};
const treeBytes = encoder.encode(JSON.stringify(tree));
const treeBlob = await upload(SECRET, treeBytes, "application/json");
check("the tree uploads as a blob", treeBlob.status === 200 && treeBlob.hash === (await sha256(treeBytes)));

// ---- pointing the site at it -----------------------------------------------
const point = (secret, cid) =>
  fetch(`${BASE}/site/current`, {
    method: "PUT",
    headers: { authorization: signed(secret, { action: "publish" }), "content-type": "application/json" },
    body: JSON.stringify({ cid }),
  });

const refused = await point(OTHER, treeBlob.hash);
check("another identity cannot point the site", refused.status === 403, String(refused.status));

const accepted = await point(SECRET, treeBlob.hash);
const acceptedBody = await accepted.json().catch(() => ({}));
check("the site accepts a pointer from an allowed identity",
  accepted.ok && acceptedBody.cid === treeBlob.hash, JSON.stringify(acceptedBody).slice(0, 120));

const missing = await point(SECRET, "f".repeat(64));
check("a tree that is not in the bucket is refused", missing.status === 404, String(missing.status));

// ---- serving ---------------------------------------------------------------
const served = await fetch(`${BASE}/wiki/site-test`);
const servedText = await served.text().catch(() => "");
check("an extensionless path serves the published page",
  served.ok && servedText.includes("published, not deployed"), servedText.slice(0, 80));
check("the response names the tree it came from",
  served.headers.get("x-site-cid") === treeBlob.hash, String(served.headers.get("x-site-cid")));
check("the blob hash is the ETag", served.headers.get("etag") === `"${page.hash}"`, String(served.headers.get("etag")));

const revalidated = await fetch(`${BASE}/wiki/site-test`, { headers: { "if-none-match": `"${page.hash}"` } });
check("an unchanged page revalidates with 304", revalidated.status === 304, String(revalidated.status));

const notebookServed = await fetch(`${BASE}/files/site-test.ipynb`);
check("a notebook is served from the same tree",
  notebookServed.ok && (await notebookServed.text()).includes('"cells"'), String(notebookServed.status));

// `/` stays the launcher: it is where every lite app reads its config from, and it is what
// redirects to `appUrl`. Answering it from the tree would break /lab and /notebooks.
const root = await fetch(`${BASE}/`);
const rootText = await root.text().catch(() => "");
check("the site root is still the app shell", root.ok && !rootText.includes("wiki index"),
  `${root.status} ${rootText.slice(0, 40)}`);

const wikiIndex = await fetch(`${BASE}/wiki/`);
check("the wiki index is served from its own directory",
  wikiIndex.ok && (await wikiIndex.text()).includes("wiki index"), String(wikiIndex.status));

// A tree that claims `/index.html` must not take the app shell's place: that page is the
// launcher the lite apps read `jupyter-config-data` from.
const shadowing = { ...tree, "/index.html": { sha256: index.hash, size: indexBytes.length, type: "text/html; charset=utf-8" } };
const shadowCid = (await upload(SECRET, encoder.encode(JSON.stringify(shadowing)), "application/json")).hash;
await point(SECRET, shadowCid);
// Without `redirect: manual` this follows `/index.html` -> `/` -> `/wiki/`, which is the
// app shell's own behaviour; the question is only whether the tree answers the path.
const shell = await fetch(`${BASE}/index.html`, { redirect: "manual" });
const shellBody = shell.status === 200 ? await shell.text() : "";
check("/index.html is not answered by the tree",
  shell.status !== 200 || !shellBody.includes("wiki index"),
  `${shell.status} ${shellBody.slice(0, 40)}`);

const launcher = await fetch(`${BASE}/lab/index.html`);
const launcherText = await launcher.text().catch(() => "");
check("the lab launcher still carries its page config",
  launcher.ok && launcherText.includes("jupyter-config-data"), `${launcher.status} len=${launcherText.length}`);

const pointer = await fetch(`${BASE}/site/current`).then((response) => response.json()).catch(() => ({}));
check("the pointer is readable", pointer.cid === shadowCid, JSON.stringify(pointer).slice(0, 80));

const untouched = await fetch(`${BASE}/lab/index.html`);
check("paths outside the tree still come from the app shell",
  untouched.ok && (await untouched.text()).includes("jupyter"), String(untouched.status));

console.log(failures ? `${failures} failure(s)` : "all checks passed");
process.exit(failures ? 1 : 0);
