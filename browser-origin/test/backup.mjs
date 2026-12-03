// Checks the client half (public/blossom.js) against a running Blossom server.
//
//   npx wrangler dev --local --port 8799
//   node test/backup.mjs http://127.0.0.1:8799
//
// The signer is injected with nostr-tools so the test does not need a browser; the
// page itself uses window.nostr or a locally generated key instead.
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";
import { openStore } from "../public/blobs.js";
import { backup } from "../public/blossom.js";

const BASE = (process.argv[2] || "http://127.0.0.1:8799").replace(/\/$/, "");
const SERVER = `${BASE}/blossom`;

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + detail}`);
  if (!ok) failures++;
};

const key = generateSecretKey();
const signer = { pubkey: getPublicKey(key), source: "test", sign: async (template) => finalizeEvent(template, key) };

const store = await openStore({ dir: "backup-test" });
const encoder = new TextEncoder();
await store.set("/index.html", encoder.encode("<h1>backup</h1>"), "text/html");
await store.set("/style.css", encoder.encode("h1{color:red}"), "text/css");
// Same bytes at a second path: one blob, two paths.
await store.set("/nested/index-copy.html", encoder.encode("<h1>backup</h1>"), "text/html");

const first = await backup({ store, server: SERVER, signer });
check("uploads one request per unique blob", first.total === 2 && first.uploaded === 2 && first.present === 0,
  JSON.stringify(first));
check("no failures", first.failures.length === 0, JSON.stringify(first.failures));

const second = await backup({ store, server: SERVER, signer });
check("repeat backup uploads nothing", second.uploaded === 0 && second.present === 2, JSON.stringify(second));

const hashes = [...(await store.uniqueHashes()).keys()];
for (const hash of hashes) {
  const fetched = await fetch(`${SERVER}/${hash}`);
  const bytes = new Uint8Array(await fetched.arrayBuffer());
  const local = await store.read(hash);
  check(`blob ${hash.slice(0, 8)} reads back identical`,
    fetched.status === 200 && Buffer.compare(Buffer.from(bytes), Buffer.from(local)) === 0);
}

// A second site with one changed file only sends that file.
await store.set("/index.html", encoder.encode("<h1>backup v2</h1>"), "text/html");
const third = await backup({ store, server: SERVER, signer });
check("editing one file uploads one blob", third.uploaded === 1 && third.present === 2, JSON.stringify(third));

// Clean up so re-runs start from the same place.
for (const hash of [...(await store.uniqueHashes()).keys()]) {
  await fetch(`${SERVER}/${hash}`, {
    method: "DELETE",
    headers: {
      authorization: `Nostr ${btoa(JSON.stringify(await signer.sign({
        kind: 24242,
        created_at: Math.floor(Date.now() / 1000),
        tags: [["t", "delete"], ["x", hash], ["expiration", String(Math.floor(Date.now() / 1000) + 300)]],
        content: "Delete",
      }))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`,
    },
  });
}

console.log(failures ? `${failures} failure(s)` : "all checks passed");
process.exit(failures ? 1 : 0);
