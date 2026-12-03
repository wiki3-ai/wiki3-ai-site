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

## Remote half: pb-blossom

Reference implementation: [gahoo/pb-blossom](https://github.com/gahoo/pb-blossom) — a
Workers + R2 Blossom server. The details that matter when talking to it:

| Route | Behaviour |
| --- | --- |
| `PUT /upload` | BUD-02. Requires auth; idempotent (returns the existing descriptor if `R2.head` hits and the blob has not expired) |
| `GET`/`HEAD /<sha256>` | BUD-01. Public, supports Range, lazily deletes expired blobs |
| `DELETE /<sha256>` | BUD-12. Auth required, and only the pubkey stored in the object's metadata may delete it |
| `GET /list/<pubkey>` | BUD-12. Public, paginated over R2 |
| `OPTIONS` | `Access-Control-Allow-Origin: *`, allows `Authorization, Content-Type, X-SHA-256, X-Expire-Seconds, X-Content-Length, X-Content-Type` |

**Paths are exactly 64 hex characters — no extension.** `^/[a-f0-9]{64}$`. So a
`blossom:` URI is resolved by stripping `.ext` before the request, and the extension is
metadata for the caller (clients that sniff file types), not part of the address.

**Auth is BUD-11**: `Authorization: Nostr <base64url(kind 24242 event)>` where the event
carries `t` (`upload` or `delete`), `x` (expected SHA-256, checked against the streamed
body with `crypto.DigestStream` — a mismatch deletes the object and returns 400),
`server` (optional hostname pin), and a **required** `expiration` tag. Clock skew beyond
five minutes in the future is rejected. An optional KV namespace (`WHITELIST_KV`,
`REQUIRE_WHITELIST`) restricts which pubkeys may write.

**TTL** comes from `X-Expire-Seconds` (`DEFAULT_EXPIRE_SECONDS` fallback), stored in
custom metadata and swept by a daily cron.

## What the tab will do with it

1. Hash every file as it is mounted (already happening).
2. On publish, `HEAD /<sha256>` each distinct hash and `PUT /upload` only the misses.
   Re-publishing an edited page then costs one blob instead of the whole site.
3. Sign those uploads in the browser: `window.nostr.signEvent` when an extension is
   present, otherwise a key generated once and kept in `localStorage` (schnorr over
   secp256k1 from `@noble/curves` via `esm.sh` — no build step). The pubkey is what gets
   whitelisted in KV.
4. Record the site as path → `blossom:` URI, which is a manifest any Blossom-aware
   reader can resolve, independent of which server holds the bytes.

One dashboard step is still required before any of this can be tested remotely: R2 must
be enabled on the account. `wrangler r2 bucket list` currently fails with
`Please enable R2 through the Cloudflare Dashboard [code: 10042]`.

## Deliberately not doing

- No IPFS/IPLD or CIDs. Blossom's SHA-256 addresses are enough here; interop belongs in
  an adapter, not in the store.
- No third-party blob backend for the live site. The tab serves its own bytes; the
  remote copy exists for durability and sharing, not for every page view.
