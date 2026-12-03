// Blossom-required request/response helpers live here so worker.js stays a router.
// Behaviour follows gahoo/pb-blossom (BUD-01/02/06/11/12); see ../BLOSSOM.md.

export const BLOSSOM_PREFIX = "/blossom";

export const HEX64 = /^[0-9a-f]{64}$/;

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "x-reason, link, blossom-version",
  "blossom-version": "2.0.0",
};

export const PREFLIGHT = {
  ...CORS,
  "access-control-allow-methods": "GET, PUT, DELETE, HEAD, OPTIONS",
  "access-control-allow-headers":
    "Authorization, Content-Type, X-SHA-256, X-Expire-Seconds, X-Content-Length, X-Content-Type",
  "access-control-max-age": "86400",
};

export const json = (status, body, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store", ...extra },
  });

export const text = (status, body, extra = {}) =>
  new Response(body, {
    status,
    headers: { ...CORS, "content-type": "text/plain; charset=utf-8", ...extra },
  });

export const headers = (extra = {}) => ({ ...CORS, ...extra });

// BUD-11 sends the event as base64url without padding, but plain base64 is common too.
export function decodeAuthorization(value) {
  const standard = value.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "");
  return atob(standard + "=".repeat((4 - (standard.length % 4)) % 4));
}

// The whole auth story: a signed kind 24242 event naming the action, the blob, and
// when the permission runs out. `verify` is injected so this module stays crypto-free
// and testable (worker.js passes nostr-tools' verifyEvent).
export async function authorize(req, env, verify) {
  const header = req.headers.get("authorization") || "";
  if (!header.startsWith("Nostr ")) {
    return { ok: false, status: 401, error: "authorization must be `Nostr <base64 event>`" };
  }

  let event;
  try {
    event = JSON.parse(decodeAuthorization(header.slice(6)));
  } catch {
    return { ok: false, status: 400, error: "authorization is not base64 JSON" };
  }

  if (event?.kind !== 24242) return { ok: false, status: 400, error: "authorization event must be kind 24242" };
  if (typeof event.pubkey !== "string" || !HEX64.test(event.pubkey)) {
    return { ok: false, status: 400, error: "authorization event has no valid pubkey" };
  }
  if (!verify(event)) return { ok: false, status: 401, error: "authorization signature is invalid" };

  const tag = (name) => event.tags?.find((t) => t?.[0] === name)?.[1];
  const now = Math.floor(Date.now() / 1000);

  // BUD-11 requires `expiration` for anything that writes; `created_at` only guards
  // against clocks that are ahead of this server.
  const expiration = Number(tag("expiration"));
  if (!expiration) return { ok: false, status: 400, error: 'authorization needs an "expiration" tag' };
  if (expiration < now) return { ok: false, status: 401, error: "authorization has expired" };
  if (Number(event.created_at) > now + 300) {
    return { ok: false, status: 401, error: "authorization is dated more than 5 minutes in the future" };
  }

  const server = tag("server");
  if (server && server.toLowerCase() !== new URL(req.url).hostname.toLowerCase()) {
    return { ok: false, status: 403, error: `authorization was issued for ${server}` };
  }

  const action = tag("t");
  if (req.method === "PUT" && action !== "upload") {
    return { ok: false, status: 400, error: 'the "t" tag must be "upload"' };
  }
  if (req.method === "DELETE" && action !== "delete") {
    return { ok: false, status: 400, error: 'the "t" tag must be "delete"' };
  }

  const allowed = String(env?.ALLOWED_PUBKEYS || "")
    .split(",")
    .map((key) => key.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length && !allowed.includes(event.pubkey.toLowerCase())) {
    return { ok: false, status: 403, error: "this pubkey may not write here" };
  }

  return { ok: true, pubkey: event.pubkey, hash: tag("x") };
}

export const isExpired = (object) => {
  const deadline = Number(object?.customMetadata?.expireAt || 0);
  return deadline > 0 && deadline < Date.now() / 1000;
};

export function expirationFor(req, env) {
  const seconds = Number(req.headers.get("x-expire-seconds") ?? env?.DEFAULT_EXPIRE_SECONDS ?? 0);
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.floor(Date.now() / 1000) + Math.max(seconds, 60);
}

export const descriptor = (req, hash, size, type, uploaded) => ({
  url: new URL(BLOSSOM_PREFIX + "/" + hash, new URL(req.url).origin).toString(),
  sha256: hash,
  size,
  type: type || "application/octet-stream",
  uploaded,
});
