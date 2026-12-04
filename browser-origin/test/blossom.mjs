// End-to-end check of the /blossom routes against a running Worker.
//
//   npx wrangler dev --local --persist-to /tmp/pb-fresh --port 8799   # simulates R2
//   node test/blossom.mjs http://127.0.0.1:8799
//
// Use a throwaway --persist-to: the allow-list checks at the end lock the bucket to
// a freshly generated key, and a locked bucket refuses later runs. Run test/backup.mjs
// against the same server *before* this file, since it signs with its own key.
//
// Signs real kind 24242 events with nostr-tools, so it exercises the same auth path a
// browser client takes. No network access beyond the URL given.
import { finalizeEvent, generateSecretKey, getPublicKey } from "nostr-tools/pure";

const BASE = (process.argv[2] || "http://127.0.0.1:8799").replace(/\/$/, "");
const SERVER = new URL(BASE);

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : "  " + detail}`);
  if (!ok) failures++;
};

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (bytes) => hex(await crypto.subtle.digest("SHA-256", bytes));

function authEvent(secretKey, { action = "upload", hash, expiresIn = 300, server = true, extra = [] } = {}) {
  const tags = [["t", action]];
  if (hash) tags.push(["x", hash]);
  tags.push(["expiration", String(Math.floor(Date.now() / 1000) + expiresIn)]);
  if (server) tags.push(["server", SERVER.hostname]);
  tags.push(...extra);
  const event = finalizeEvent({
    kind: 24242,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: action === "upload" ? "Upload" : "Delete",
  }, secretKey);
  // BUD-11: base64url without padding.
  return `Nostr ${btoa(JSON.stringify(event)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

const upload = (authorization, body, type = "text/plain") =>
  fetch(`${BASE}/blossom/upload`, { method: "PUT", headers: { authorization, "content-type": type }, body });

const body = new TextEncoder().encode("hello blossom\n");
const hash = await sha256(body);
const key = generateSecretKey();
const pubkey = getPublicKey(key);
const otherKey = generateSecretKey();

// --- upload -----------------------------------------------------------------
const first = await upload(authEvent(key, { hash }), body);
const firstJson = await first.json().catch(() => ({}));
check("PUT /upload accepts a signed blob", first.status === 200 && firstJson.sha256 === hash,
  `${first.status} ${JSON.stringify(firstJson)}`);
check("descriptor carries size and type", firstJson.size === body.length && firstJson.type === "text/plain",
  JSON.stringify(firstJson));

// --- read back ---------------------------------------------------------------
const got = await fetch(`${BASE}/blossom/${hash}`);
const gotBytes = new Uint8Array(await got.arrayBuffer());
check("GET /<sha256> returns the same bytes", got.status === 200 && (await sha256(gotBytes)) === hash,
  String(got.status));
check("GET sets the stored content type", got.headers.get("content-type")?.startsWith("text/plain"),
  got.headers.get("content-type"));

const head = await fetch(`${BASE}/blossom/${hash}`, { method: "HEAD" });
check("HEAD reports the hash and length",
  head.status === 200 && head.headers.get("x-sha-256") === hash && head.headers.get("content-length") === String(body.length),
  `${head.status} ${head.headers.get("x-sha-256")}`);

const ranged = await fetch(`${BASE}/blossom/${hash}`, { headers: { range: "bytes=0-4" } });
check("range request returns 206", ranged.status === 206 && (await ranged.text()) === "hello",
  String(ranged.status));

// --- idempotency and integrity ----------------------------------------------
const again = await upload(authEvent(key, { hash }), body);
check("re-upload is idempotent", again.status === 200, String(again.status));

const wrongHash = await sha256(new TextEncoder().encode("something else"));
const mismatch = await upload(authEvent(key, { hash: wrongHash }), body);
check("hash mismatch is rejected", mismatch.status === 400, String(mismatch.status));
check("mismatched bytes are not left behind", (await fetch(`${BASE}/blossom/${wrongHash}`)).status === 404);

// --- auth rules --------------------------------------------------------------
const noExpiry = await upload(authEvent(key, { hash, expiresIn: -400 }), body);
check("expired authorization is rejected", noExpiry.status === 401, String(noExpiry.status));

const noX = await upload(authEvent(key, {}), body);
check("upload without an x tag is rejected", noX.status === 400, String(noX.status));

const wrongAction = await upload(authEvent(key, { hash, action: "delete" }), body);
check("delete token cannot upload", wrongAction.status === 400, String(wrongAction.status));

const wrongServer = await upload(authEvent(key, { hash, server: false, extra: [["server", "elsewhere.example"]] }), body);
check("token pinned to another server is rejected", wrongServer.status === 403, String(wrongServer.status));

const anonymous = await fetch(`${BASE}/blossom/upload`, { method: "PUT", body });
check("unauthenticated upload is rejected", anonymous.status === 401, String(anonymous.status));

// --- listing and deletion ----------------------------------------------------
const listed = await (await fetch(`${BASE}/blossom/list/${pubkey}`)).json();
check("list returns the uploader's blob", Array.isArray(listed) && listed.some((b) => b.sha256 === hash),
  JSON.stringify(listed).slice(0, 120));

const stolen = await fetch(`${BASE}/blossom/${hash}`, {
  method: "DELETE",
  headers: { authorization: authEvent(otherKey, { action: "delete", hash, server: false }) },
});
check("another pubkey cannot delete", stolen.status === 403, String(stolen.status));

const removed = await fetch(`${BASE}/blossom/${hash}`, {
  method: "DELETE",
  headers: { authorization: authEvent(key, { action: "delete", hash, server: false }) },
});
check("owner can delete", removed.status === 200, String(removed.status));
check("deleted blob is gone", (await fetch(`${BASE}/blossom/${hash}`)).status === 404);

// --- write allow list --------------------------------------------------------
// Runs last on purpose: locking is one-way for this bucket.
const allow0 = await (await fetch(`${BASE}/blossom/allow`)).json();
check("a fresh bucket starts unlocked", allow0.locked === false, JSON.stringify(allow0));

const lockAnonymous = await fetch(`${BASE}/blossom/allow`, { method: "POST" });
check("locking needs a signature", lockAnonymous.status === 401, String(lockAnonymous.status));

const locked = await fetch(`${BASE}/blossom/allow`, {
  method: "POST",
  headers: { authorization: authEvent(key, { action: "allow" }) },
});
check("the first key locks the server", locked.status === 200, `${locked.status} ${await locked.text()}`);

const allow1 = await (await fetch(`${BASE}/blossom/allow`)).json();
check("the allow list reports that key", allow1.locked === true && allow1.pubkeys.includes(pubkey),
  JSON.stringify(allow1));

const blocked = await upload(authEvent(otherKey, { hash }), body);
check("a locked server rejects other keys", blocked.status === 403, String(blocked.status));

const stillAllowed = await upload(authEvent(key, { hash }), body);
check("the locking key can still write", stillAllowed.status === 200, String(stillAllowed.status));

const relock = await fetch(`${BASE}/blossom/allow`, {
  method: "POST",
  headers: { authorization: authEvent(otherKey, { action: "allow" }) },
});
check("another key cannot take the lock", relock.status === 403, String(relock.status));


// --- Cloudflare-backed write tickets ----------------------------------------
// The deployed Worker and this test must share TICKET_SECRET (browser-origin/.dev.vars
// locally), which is what lets a user write from any browser after logging in.
const { issueTicket } = await import("../blossom.js");
const SECRET = process.env.TICKET_SECRET || "dev-only-secret";

const noBearer = await fetch(`${BASE}/blossom/ticket`, { method: "POST" });
check("tickets need a bearer token", noBearer.status === 401, String(noBearer.status));

const bogusBearer = await fetch(`${BASE}/blossom/ticket`, {
  method: "POST",
  headers: { authorization: "Bearer not-a-real-cloudflare-token" },
});
check("a token Cloudflare rejects gets no ticket", bogusBearer.status === 403, String(bogusBearer.status));

// Fresh bytes, so this object is owned by the ticket rather than by the Nostr key
// that already stored `body` above.
const ticketBody = new TextEncoder().encode("blob owned by a cloudflare session");
const ticketHash = await sha256(ticketBody);

const issued = await issueTicket({ TICKET_SECRET: SECRET }, "cf:test-account");
const ticketUpload = await fetch(`${BASE}/blossom/upload`, {
  method: "PUT",
  headers: { authorization: `Ticket ${issued.ticket}`, "content-type": "text/plain" },
  body: ticketBody,
});
check("a valid ticket uploads without a Nostr key", ticketUpload.status === 200,
  `${ticketUpload.status} ${(await ticketUpload.text()).slice(0, 90)}`);
const ticketDescriptor = await (await fetch(`${BASE}/blossom/${ticketHash}`)).text();
check("the server derived the hash from the body", ticketDescriptor === "blob owned by a cloudflare session",
  ticketDescriptor.slice(0, 40));

const tampered = await fetch(`${BASE}/blossom/upload`, {
  method: "PUT",
  headers: { authorization: `Ticket ${issued.ticket.slice(0, -4)}beef`, "content-type": "text/plain" },
  body,
});
check("a tampered ticket is refused", tampered.status === 401, String(tampered.status));

const expired = await issueTicket({ TICKET_SECRET: SECRET }, "cf:test-account", -10);
const expiredUpload = await fetch(`${BASE}/blossom/upload`, {
  method: "PUT",
  headers: { authorization: `Ticket ${expired.ticket}`, "content-type": "text/plain" },
  body,
});
check("an expired ticket is refused", expiredUpload.status === 401, String(expiredUpload.status));

// A ticket comes from the account that owns the bucket, so a locked Nostr allow
// list must not block it.
const ticketDelete = await fetch(`${BASE}/blossom/${ticketHash}`, {
  method: "DELETE",
  headers: { authorization: `Ticket ${issued.ticket}` },
});
check("a ticket may delete what it uploaded", ticketDelete.status === 200, String(ticketDelete.status));

const nostrOwned = await upload(authEvent(key, { hash }), body);
const ticketCannotSteal = await fetch(`${BASE}/blossom/${hash}`, {
  method: "DELETE",
  headers: { authorization: `Ticket ${issued.ticket}` },
});
check("a ticket cannot delete another identity's blob", nostrOwned.status === 200 && ticketCannotSteal.status === 403,
  `${nostrOwned.status}/${ticketCannotSteal.status}`);

// One request instead of a HEAD per blob: the difference between a publish that costs
// a round trip per file and one that costs three.
const absentHash = "0".repeat(64);
const missingResponse = await fetch(`${BASE}/blossom/missing`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ hashes: [hash, absentHash, "not-a-hash"] }),
});
const missingBody = await missingResponse.json().catch(() => ({}));
check("missing answers with only the blobs that are absent",
  missingResponse.ok
    && Array.isArray(missingBody.missing)
    && !missingBody.missing.includes(hash)
    && missingBody.missing.includes(absentHash)
    && !missingBody.missing.includes("not-a-hash"),
  JSON.stringify(missingBody));

// Above a couple of dozen hashes the server stops asking per blob and walks the bucket
// listing instead, to stay inside the subrequest budget. Same answer, one round trip.
const many = [hash, ...Array.from({ length: 40 }, (_, index) => index.toString(16).padStart(64, "a"))];
const bulkResponse = await fetch(`${BASE}/blossom/missing`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ hashes: many }),
});
const bulkBody = await bulkResponse.json().catch(() => ({}));
check("a large set is answered by listing the bucket",
  bulkResponse.ok
    && typeof bulkBody.listed === "number"
    && bulkBody.checked === many.length
    && !bulkBody.missing.includes(hash)
    && bulkBody.missing.length === many.length - 1,
  JSON.stringify(bulkBody).slice(0, 200));

const missingGet = await fetch(`${BASE}/blossom/missing`);
check("missing is POST only", missingGet.status === 405, String(missingGet.status));

console.log(failures ? `${failures} failure(s)` : "all checks passed");
process.exit(failures ? 1 : 0);
