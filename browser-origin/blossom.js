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

// ---- write tickets ----------------------------------------------------------
// A Nostr key lives in one browser, but the person publishing may use any browser,
// and they already log in to Cloudflare. So the same site can mint a short-lived
// ticket once it has verified a Cloudflare access token, and writes may present
// either credential. The ticket is an HMAC over {subject, expiry}; only this Worker
// can mint one, because only it holds TICKET_SECRET.

const encoder = new TextEncoder();

export const ticketEnabled = (env) => Boolean(env?.TICKET_SECRET);

async function hmacKey(env) {
  return crypto.subtle.importKey("raw", encoder.encode(env.TICKET_SECRET), { name: "HMAC", hash: "SHA-256" }, false,
    ["sign", "verify"]);
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

// subject is opaque to the client and stable per account, e.g. "cf:<account id>".
export async function issueTicket(env, subject, ttlSeconds = 3600) {
  const payload = b64url(encoder.encode(JSON.stringify({
    sub: subject,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  })));
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(env), encoder.encode(payload));
  return { ticket: `${payload}.${b64url(signature)}`, expires: Math.floor(Date.now() / 1000) + ttlSeconds, subject };
}

export async function verifyTicket(env, value) {
  if (!ticketEnabled(env)) return { ok: false, status: 503, error: "this server has no TICKET_SECRET set" };
  const [payload, signature] = String(value || "").split(".");
  if (!payload || !signature) return { ok: false, status: 401, error: "malformed ticket" };

  const standard = signature.replace(/-/g, "+").replace(/_/g, "/");
  const raw = Uint8Array.from(atob(standard + "=".repeat((4 - (standard.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const good = await crypto.subtle.verify("HMAC", await hmacKey(env), raw, encoder.encode(payload));
  if (!good) return { ok: false, status: 401, error: "ticket signature is invalid" };

  let claims;
  try {
    claims = JSON.parse(decodeAuthorization(payload));
  } catch {
    return { ok: false, status: 401, error: "ticket payload is not JSON" };
  }
  if (!(Number(claims.exp) > Math.floor(Date.now() / 1000))) {
    return { ok: false, status: 401, error: "ticket has expired" };
  }
  return { ok: true, subject: String(claims.sub || "") };
}

// BUD-11 sends the event as base64url without padding, but plain base64 is common too.
export function decodeAuthorization(value) {
  const standard = value.replace(/-/g, "+").replace(/_/g, "/").replace(/\s/g, "");
  return atob(standard + "=".repeat((4 - (standard.length % 4)) % 4));
}

// The whole auth story: a signed kind 24242 event naming the action, the blob, and
// when the permission runs out. `verify` is injected so this module stays crypto-free
// and testable (worker.js passes nostr-tools' verifyEvent).
export async function authorize(req, env, verify, { actions = null } = {}) {
  const header = req.headers.get("authorization") || "";

  // A ticket from this Worker (obtained with a Cloudflare login) is the portable
  // credential; the Nostr event below stays supported for Blossom-native clients.
  if (header.startsWith("Ticket ")) {
    const checked = await verifyTicket(env, header.slice(7).trim());
    if (!checked.ok) return { ok: false, status: checked.status || 401, error: checked.error };
    return { ok: true, identity: checked.subject, via: "ticket" };
  }

  if (!header.startsWith("Nostr ")) {
    return { ok: false, status: 401, error: "authorization must be `Nostr <base64 event>` or `Ticket <ticket>`" };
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
  // Routes that are not blob writes name their own action ("publish", for the site's
  // pointer) so a signature made for one purpose cannot be replayed as another.
  if (actions) {
    if (!actions.includes(action)) {
      return { ok: false, status: 400, error: `the "t" tag must be ${actions.map((a) => `"${a}"`).join(" or ")}` };
    }
  } else {
    if (req.method === "PUT" && action !== "upload") {
      return { ok: false, status: 400, error: 'the "t" tag must be "upload"' };
    }
    if (req.method === "DELETE" && action !== "delete") {
      return { ok: false, status: 400, error: 'the "t" tag must be "delete"' };
    }
  }

  const allowed = String(env?.ALLOWED_PUBKEYS || "")
    .split(",")
    .map((key) => key.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length && !allowed.includes(event.pubkey.toLowerCase())) {
    return { ok: false, status: 403, error: "this pubkey may not write here" };
  }

  return { ok: true, pubkey: event.pubkey, identity: `nostr:${event.pubkey}`, via: "nostr", hash: tag("x") };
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
