# Storage: local first, Blossom shaped

The tab is the only place a site lives while it is being served. `public/blobs.js` is
that store:

- **Blobs are named by their SHA-256.** `blobs/<hash>` in OPFS, so identical bytes are
  written once no matter how many paths use them, and the name is the integrity check.
- **Paths are a separate index.** `index.json` in the same directory maps
  `path -> {hash, size, type, demo}`, which is the mutable part Blossom deliberately
  does not define.
- **OPFS when available, memory otherwise.** A site survives a reload with no server
  involved; in Node tests and private-mode Safari the same API runs on a `Map`.
- **BUD-10 URIs** (`blossom:<sha256>.<ext>?xs=…&sz=…`) are produced for any path, so a
  file's identity can be recorded anywhere without copying the bytes.

That layout is chosen so the local store *is* a Blossom store: handing a blob to a
remote server is a `PUT`, and reading it back is a `GET` of the same hash.

## Remote half: implemented, on `/blossom`

Reference implementation: [gahoo/pb-blossom](https://github.com/gahoo/pb-blossom) — a
Workers + R2 Blossom server. Ours follows its behaviour and lives in the same Worker as
the tunnel (`blossom.js` for auth/CORS, `blossom-r2.js` for the bucket work), mounted on
`/blossom` because Blossom wants `GET /<sha256>` at the root and the tunnel owns every
other path. Clients point at `<host>/blossom`.

| Route | Behaviour |
| --- | --- |
| `PUT /blossom/upload` | BUD-02. Requires auth; idempotent (returns the existing descriptor if `R2.head` hits and the blob has not expired) |
| `GET`/`HEAD /blossom/<sha256>` | BUD-01. Public, supports Range, lazily deletes expired blobs |
| `DELETE /blossom/<sha256>` | BUD-12. Auth required, and only the pubkey stored in the object's metadata may delete it |
| `GET /blossom/list/<pubkey>` | BUD-12. Public, paginated over R2 |
| `POST /blossom/missing` | Not a BUD. `{"hashes":[sha256…]}` in, `{"missing":[…]}` out — answers "what do you not have" in one request instead of a HEAD per blob. Unauthenticated, since it says nothing a `GET` would not |
| `OPTIONS /blossom/*` | `Access-Control-Allow-Origin: *`, allows `Authorization, Content-Type, X-SHA-256, X-Expire-Seconds, X-Content-Length, X-Content-Type` |

**Paths are exactly 64 hex characters — no extension.** `^/[a-f0-9]{64}$`. So a
`blossom:` URI is resolved by stripping `.ext` before the request, and the extension is
metadata for the caller (clients that sniff file types), not part of the address.

**Auth is BUD-11**: `Authorization: Nostr <base64url(kind 24242 event)>` where the event
carries `t` (`upload` or `delete`), `x` (expected SHA-256, checked against the streamed
body with `crypto.DigestStream` — a mismatch deletes the object and returns 400),
`server` (optional hostname pin), and a **required** `expiration` tag. Signatures are
verified with `nostr-tools`' `verifyEvent`. `ALLOWED_PUBKEYS` (comma-separated, empty
means anyone with a valid signature) is the write allow list, in place of pb-blossom's KV
whitelist.

**TTL** comes from `X-Expire-Seconds` (`DEFAULT_EXPIRE_SECONDS` fallback, empty = keep
forever), stored in custom metadata, filtered on read, and swept by a daily cron.

## The tab's half

`public/blossom.js` turns "back up" into one request per *unique* blob: `HEAD`, then
`PUT /upload` for the misses. Signing uses `window.nostr` when an extension is present
and otherwise a key generated once and kept in `localStorage`, with schnorr over
secp256k1 from `@noble/curves` on `esm.sh` — no build step, no server-side identity.
The pubkey is shown in the page so it can be pasted into `ALLOWED_PUBKEYS`.

`public/backup.js` wires that to **Back up blobs** on the host page. Because the store is
content addressed, the second press uploads nothing, and editing one file uploads one
blob.

`test/blossom.mjs` and `test/backup.mjs` run against `npx wrangler dev --local` (which
simulates R2) and sign real kind 24242 events, so the auth path is exercised end to end.

## Who may write

Two credentials are accepted on `PUT /upload` and `DELETE`, and neither ties the store
to one browser:

**A Cloudflare session (normal path).** After consent the browser holds a Cloudflare
access token, so `POST /blossom/ticket` verifies it against `api.cloudflare.com` and
mints a one-hour HMAC ticket (`Ticket <payload>.<sig>`, signed with `TICKET_SECRET`).
Writes present that. Logging in from a different browser therefore just works — the
identity is the account, not a key in `localStorage`. With a ticket there is no signed
`x` tag, so the server derives the hash from the body itself, which keeps every object
content-addressed. Tickets belong to whoever owns the account, so they are not subject
to the allow list below; they can only delete blobs uploaded under the same identity.

**A Nostr key (BUD-11, Blossom-native clients).** Unchanged: kind 24242 with `t`, `x`,
`expiration`. For those writes there is also `GET /blossom/allow` (public) and
`POST /blossom/allow` (signed, no `x`): if nobody is listed, the first key becomes the
list; afterwards only a listed key can add itself. That is a fallback for deployments
using Nostr clients, not the publish path, and it is one-way for the bucket.

`TICKET_SECRET` (a Worker secret) enables tickets; without it the ticket route answers
503. `ALLOWED_PUBKEYS` in `wrangler.toml` still applies to Nostr writes only.

## Publishing as a manifest

`public/manifest.js` turns the mounted site into `path -> {sha256, size, type}` and
generates the Worker that serves it. The script contains no file contents, only where
the blobs are, so its size does not depend on the site; the reader fetches a blob once,
caches it at the edge (blobs are immutable and named by hash), and answers with the
manifest's content type plus `x-published-at` and `x-blob-sha256`.
`/__manifest.json` on the published site dumps the index.

**The reader cannot read from `/blossom` itself.** A Worker is not allowed to fetch
another Worker on its own zone — the request comes back as `error code: 1042` — and the
published site is a Worker too. So `BLOB_PUBLIC_URL` points at the bucket's public URL
(`wrangler r2 bucket dev-url enable wiki3-blossom`, or a custom domain), and
`GET /blossom` reports it. Publish fails over to inline files if that value is unset,
because a published site whose blobs are unreachable is worse than a fat script.

Public read access is acceptable here: every blob is content-addressed content of a
public site, and writes still need a ticket. `_allow.json` is public information too
(`GET /blossom/allow` already lists it).

`test/manifest.mjs` runs the generated Worker with stubbed `fetch`/`caches`, so
routing, cache reuse, 404/405/502 paths and the manifest endpoint are covered without
deploying anything.

## Bootstrap, and why it is a page

Two Cloudflare steps stand between an empty account and a working blob store:

1. **An R2 subscription.** Dashboard-only — no API creates it
   (`/accounts/{id}/r2/buckets` answers `10042` until the free-tier checkout is done).
2. **The bucket itself.** `POST /accounts/{id}/r2/buckets` does that, so the app does it.

`/host/setup` therefore ships a **Blob bucket** section: paste the same API token used to
create the OAuth client, press *Create bucket*, and it lists the buckets and creates
`wiki3-blossom` through the `/host/api/r2-bucket` relay. If R2 is not subscribed it
reports the one instruction that remains (open Storage & databases → R2 and complete the
checkout) instead of a raw error code.

Because a Worker cannot be deployed with a binding to a bucket that does not exist, the
order is: deploy without the binding, create the bucket from the page, deploy again. The
serving code already tolerates a missing binding by answering 503.

When the account has more than one writer, put the pubkey shown in the page's Advanced
panel into `ALLOWED_PUBKEYS`, so only that identity may upload.

## Verified

- `test/blossom.mjs` — 18 checks against the deployed Worker and the real bucket: signed
  upload, descriptor, GET/HEAD/Range, idempotent re-upload, hash mismatch rejected and
  not left in the bucket, expired token, missing `x` tag, wrong `t` action, wrong
  `server` tag, unauthenticated upload, list, delete by another pubkey refused, owner
  delete, gone afterwards.
- `test/backup.mjs` and the browser: three files with one duplicate upload as two blobs,
  and pressing **Back up blobs** again uploads nothing.

## Deliberately not doing

- No IPFS/IPLD or CIDs. Blossom's SHA-256 addresses are enough here; interop belongs in
  an adapter, not in the store.
- No third-party blob backend for the live site. The tab serves its own bytes; the
  remote copy exists for durability and sharing, not for every page view.
