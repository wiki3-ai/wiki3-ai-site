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

## Before it works remotely

R2 is still not activated on this account: `wrangler r2 bucket create wiki3-blossom`
returns `Please enable R2 through the Cloudflare Dashboard [code: 10042]`, which is
account onboarding, not a token scope. Until a bucket named `wiki3-blossom` exists,
`wrangler deploy` fails on the binding — so the live Worker currently cannot be
redeployed.

## Deliberately not doing

- No IPFS/IPLD or CIDs. Blossom's SHA-256 addresses are enough here; interop belongs in
  an adapter, not in the store.
- No third-party blob backend for the live site. The tab serves its own bytes; the
  remote copy exists for durability and sharing, not for every page view.
