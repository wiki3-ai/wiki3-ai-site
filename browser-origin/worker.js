/**
 * worker.js — the relay half of instant publish: a public URL served by an open tab.
 * Deploy to your OWN Cloudflare account (free plan): npx wrangler deploy
 *
 *   visitor ── https://<host>/ ──> Worker ── WebSocket ──> the publishing tab
 *
 * Each tunnel id is a Durable Object that holds the tab's WebSocket (with
 * hibernation, so idle tunnels cost ~nothing). The DO has no state about files;
 * the tab answers every request from its own memory/OPFS.
 *
 * Why a Worker instead of a trycloudflare.com quick tunnel: provisioning a quick
 * tunnel is CORS-locked, and its connector protocol needs raw TLS/TCP or QUIC
 * (cloudflared acts as the HTTP/2 server), none of which a browser can speak.
 * Something has to terminate a browser-safe WebSocket hop — this is that something.
 * See ./README.md.
 */
import { verifyEvent } from "nostr-tools/pure";
import { BLOSSOM_PREFIX } from "./blossom.js";
import { blossomRoute } from "./blossom-r2.js";

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);

    // Same-origin relay for the Publish button. The browser cannot call
    // api.cloudflare.com directly (it sends no CORS headers), and the OAuth token
    // endpoint only accepts registered origins, so the host page posts here and
    // this Worker forwards with the user's own bearer token. Nothing is stored.
    if (url.pathname.startsWith("/host/api/")) return publishApi(req, url);

    // Host UI lives on the worker itself, so the tab needs nothing local.
    if (url.pathname === "/host" || url.pathname.startsWith("/host/")) {
      return hostPage(req, env, url);
    }

    // Content-addressed blob store. It has to be mounted on a prefix of its own:
    // Blossom wants `GET /<sha256>` at the root, and every other path belongs to the
    // tunnel. Clients are pointed at `<origin>/blossom`.
    if (url.pathname === BLOSSOM_PREFIX || url.pathname.startsWith(BLOSSOM_PREFIX + "/")) {
      return blossomRoute(req, env, ctx, url, verifyEvent);
    }

    const doId = env.TUNNELS.idFromName(tunnelIdFor(url, env));
    const stub = env.TUNNELS.get(doId);
    // Forward the ORIGINAL request: rebuilding it as `new Request(req)` drops the
    // WebSocket upgrade state, breaking the tab's wss:// handshake.
    return stub.fetch(req);
  },

  // Expired blobs are also filtered on read; this is what actually frees the bytes.
  async scheduled(controller, env) {
    if (!env.R2) return;
    const now = Math.floor(Date.now() / 1000);
    let cursor;
    do {
      const listed = await env.R2.list({ cursor, include: ["customMetadata"] });
      for (const object of listed.objects) {
        const expiresAt = Number(object.customMetadata?.expireAt || 0);
        if (expiresAt && expiresAt < now) await env.R2.delete(object.key);
      }
      cursor = listed.truncated ? listed.cursor : undefined;
    } while (cursor);
  },
};

// Tunnel id comes from the hostname: "<tunnel>.example.com" or
// "<tunnel>.<script>.<subdomain>.workers.dev". A bare "<script>.<subdomain>.workers.dev"
// host has no spare label, so it falls back to DEFAULT_TUNNEL (a single shared tunnel).
function tunnelIdFor(url, env) {
  const labels = url.hostname.split(".");
  // ".example.com" leaves 2 reserved labels; ".workers.dev" leaves 3, plus the script name.
  const reserved = url.hostname.endsWith(".workers.dev") ? 4 : 2;
  if (labels.length > reserved) return labels[0];
  return env.DEFAULT_TUNNEL || "default";
}

// Host UI served from the `[assets]` binding (see wrangler.toml). `/host` is
// redirected to `/host/` so the page's relative `./origin.js` resolves under it.
function hostPage(req, env, url) {
  if (!env.HOST_PAGE) {
    return new Response("No HOST_PAGE assets binding configured.\n", {
      status: 500,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  if (url.pathname === "/host") {
    return Response.redirect(new URL("/host/", url.origin).toString(), 301);
  }
  // The assets layer canonicalizes "/index.html" to "/", which would drop the
  // visitor into the tunnel root; keep them on the host page instead.
  if (url.pathname === "/host/index.html") {
    return Response.redirect(new URL("/host/", url.origin).toString(), 301);
  }
  const assetUrl = new URL(url);
  // "/host/" maps to the assets root; the assets layer resolves that to index.html.
  // (Asking for "/index.html" would 307 straight back to "/", i.e. the tunnel root.)
  assetUrl.pathname = url.pathname.slice("/host".length) || "/";
  return env.HOST_PAGE.fetch(new Request(assetUrl, req));
}

// Publish relay. Routes are same-origin with the host page, so no CORS headers
// are involved; `authorization` is forwarded verbatim and never logged.
export async function publishApi(req, url) {
  const API = "https://api.cloudflare.com/client/v4";
  const json = (status, body) => new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
  const forward = async (upstream) => new Response(upstream.body, {
    status: upstream.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
  const auth = req.headers.get("authorization") || "";
  const account = url.searchParams.get("account") || "";
  const name = url.searchParams.get("name") || "";

  try {
    switch (url.pathname) {
      case "/host/api/token": {
        if (req.method !== "POST") return json(405, { error: "POST only" });
        return forward(await fetch("https://dash.cloudflare.com/oauth2/token", {
          method: "POST",
          headers: {
            "content-type": req.headers.get("content-type") || "application/x-www-form-urlencoded",
            accept: "application/json",
          },
          body: await req.arrayBuffer(),
        }));
      }
      case "/host/api/accounts": {
        if (!auth) return json(401, { error: "missing bearer token" });
        return forward(await fetch(`${API}/accounts`, { headers: { authorization: auth } }));
      }
      case "/host/api/subdomain": {
        if (!auth) return json(401, { error: "missing bearer token" });
        if (!/^[0-9a-f]{32}$/i.test(account)) return json(400, { error: "bad account id" });
        return forward(await fetch(`${API}/accounts/${account}/workers/subdomain`, {
          headers: { authorization: auth },
        }));
      }
      case "/host/api/oauth-clients": {
        // Listing existing clients is how the setup page distinguishes "this ID was
        // deleted" from "this ID is fine, something else is wrong".
        if (req.method !== "GET") return json(405, { error: "GET only" });
        if (!auth) return json(401, { error: "missing bearer token" });
        if (!/^[0-9a-f]{32}$/i.test(account)) return json(400, { error: "bad account id" });
        return forward(await fetch(`${API}/accounts/${account}/oauth_clients`, {
          headers: { authorization: auth },
        }));
      }
      case "/host/api/oauth-client": {
        // One-time publisher setup: create the OAuth client with the publisher's
        // own API token (permission: OAuth Client Write). Nothing is stored.
        if (!auth) return json(401, { error: "missing bearer token" });
        if (!/^[0-9a-f]{32}$/i.test(account)) return json(400, { error: "bad account id" });
        if (req.method === "GET") {
          const clientId = url.searchParams.get("client_id") || "";
          if (!/^[0-9a-f]{32}$/i.test(clientId)) return json(400, { error: "bad client id" });
          return forward(await fetch(`${API}/accounts/${account}/oauth_clients/${clientId}`, {
            headers: { authorization: auth },
          }));
        }
        if (req.method !== "POST") return json(405, { error: "GET or POST only" });
        return forward(await fetch(`${API}/accounts/${account}/oauth_clients`, {
          method: "POST",
          headers: { authorization: auth, "content-type": "application/json" },
          body: await req.arrayBuffer(),
        }));
      }
      case "/host/api/enable-subdomain": {
        // Raw API uploads do not route the script on workers.dev; Wrangler does this
        // as a separate POST. Without it the host answers `error code: 1042`.
        if (req.method !== "POST") return json(405, { error: "POST only" });
        if (!auth) return json(401, { error: "missing bearer token" });
        if (!/^[0-9a-f]{32}$/i.test(account)) return json(400, { error: "bad account id" });
        if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) return json(400, { error: "bad worker name" });
        return forward(await fetch(`${API}/accounts/${account}/workers/scripts/${name}/subdomain`, {
          method: "POST",
          headers: { authorization: auth, "content-type": "application/json" },
          body: JSON.stringify({ enabled: true }),
        }));
      }
      case "/host/api/assets-session": {
        // Phase 1 of the static-assets flow: register a manifest, get an upload JWT
        // and the buckets of hashes that still need uploading.
        if (req.method !== "POST") return json(405, { error: "POST only" });
        if (!auth) return json(401, { error: "missing bearer token" });
        if (!/^[0-9a-f]{32}$/i.test(account)) return json(400, { error: "bad account id" });
        if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) return json(400, { error: "bad worker name" });
        return forward(await fetch(`${API}/accounts/${account}/workers/scripts/${name}/assets-upload-session`, {
          method: "POST",
          headers: { authorization: auth, "content-type": "application/json" },
          body: await req.arrayBuffer(),
        }));
      }
      case "/host/api/assets-upload": {
        // Phase 2: the page authenticates with the short-lived upload JWT from
        // phase 1, not with the user's access token.
        if (req.method !== "POST") return json(405, { error: "POST only" });
        if (!auth) return json(401, { error: "missing bearer token" });
        if (!/^[0-9a-f]{32}$/i.test(account)) return json(400, { error: "bad account id" });
        return forward(await fetch(`${API}/accounts/${account}/workers/assets/upload?base64=true`, {
          method: "POST",
          headers: { authorization: auth, "content-type": req.headers.get("content-type") || "" },
          body: await req.arrayBuffer(),
        }));
      }
      case "/host/api/r2-buckets": {
        // Read-only listing, used to tell "bucket is missing" from "no R2 subscription".
        if (!auth) return json(401, { error: "missing bearer token" });
        if (!/^[0-9a-f]{32}$/i.test(account)) return json(400, { error: "bad account id" });
        return forward(await fetch(`${API}/accounts/${account}/r2/buckets`, {
          headers: { authorization: auth },
        }));
      }
      case "/host/api/r2-bucket": {
        // Bucket creation is the one Cloudflare side effect the page can do itself
        // after the account has an R2 subscription (that checkout is dashboard-only).
        if (req.method !== "POST") return json(405, { error: "POST only" });
        if (!auth) return json(401, { error: "missing bearer token" });
        if (!/^[0-9a-f]{32}$/i.test(account)) return json(400, { error: "bad account id" });
        if (!/^[a-z0-9][a-z0-9-]{2,62}[a-z0-9]$/.test(name)) return json(400, { error: "bad bucket name" });
        return forward(await fetch(`${API}/accounts/${account}/r2/buckets`, {
          method: "POST",
          headers: { authorization: auth, "content-type": "application/json" },
          body: JSON.stringify({ name }),
        }));
      }
      case "/host/api/zone": {
        // A custom domain is attached by zone id, so the hostname's zone has to be found
        // first. `?name=wiki3.dev` rather than the site's hostname: subdomains live in
        // the zone, they are not zones themselves.
        if (req.method !== "GET") return json(405, { error: "GET only" });
        if (!auth) return json(401, { error: "missing bearer token" });
        const zoneName = url.searchParams.get("name") || "";
        if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(zoneName)) return json(400, { error: "bad zone name" });
        return forward(await fetch(`${API}/zones?name=${encodeURIComponent(zoneName)}`, {
          headers: { authorization: auth },
        }));
      }
      case "/host/api/worker-domain": {
        // Attaches (or moves) a hostname to the published Worker. Cloudflare creates the
        // DNS record and certificate for a zone in the same account.
        if (req.method !== "PUT") return json(405, { error: "PUT only" });
        if (!auth) return json(401, { error: "missing bearer token" });
        if (!/^[0-9a-f]{32}$/i.test(account)) return json(400, { error: "bad account id" });
        if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) return json(400, { error: "bad worker name" });
        const hostname = (url.searchParams.get("hostname") || "").toLowerCase();
        const zoneId = url.searchParams.get("zone") || "";
        if (!/^[a-z0-9][a-z0-9.-]{1,251}[a-z0-9]$/.test(hostname)) return json(400, { error: "bad hostname" });
        if (!/^[0-9a-f]{32}$/i.test(zoneId)) return json(400, { error: "bad zone id" });
        return forward(await fetch(`${API}/accounts/${account}/workers/domains`, {
          method: "PUT",
          headers: { authorization: auth, "content-type": "application/json" },
          body: JSON.stringify({
            environment: "production",
            hostname,
            service: name,
            zone_id: zoneId,
          }),
        }));
      }
      case "/host/api/deploy": {
        if (req.method !== "PUT") return json(405, { error: "PUT only" });
        if (!auth) return json(401, { error: "missing bearer token" });
        if (!/^[0-9a-f]{32}$/i.test(account)) return json(400, { error: "bad account id" });
        // Workers script names are lowercase alphanumerics and dashes.
        if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) return json(400, { error: "bad worker name" });
        return forward(await fetch(`${API}/accounts/${account}/workers/scripts/${name}`, {
          method: "PUT",
          headers: {
            authorization: auth,
            // The multipart boundary must reach the API unchanged.
            "content-type": req.headers.get("content-type") || "",
          },
          body: await req.arrayBuffer(),
        }));
      }
      default:
        return json(404, { error: "unknown publish route" });
    }
  } catch (e) {
    return json(502, { error: `relay failed: ${e}` });
  }
}

export class TunnelDO {
  constructor(state) { this.state = state; this.pending = new Map(); }

  get ws() { return this.state.getWebSockets()[0] || null; } // hibernation-safe lookup

  async fetch(req) {
    const upgrade = (req.headers.get("upgrade") || "").toLowerCase();

    if (upgrade === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.state.acceptWebSocket(server);        // hibernation: DO can sleep while idle
      server.serializeAttachment({ role: "tab" });
      return new Response(null, { status: 101, webSocket: client });
    }

    const ws = this.ws;
    if (!ws) return new Response("origin tab not connected", { status: 503 });

    // marshal the visitor request down to the tab
    const id = crypto.randomUUID();
    const body = await req.arrayBuffer();
    const headers = {};
    for (const [k, v] of req.headers) headers[k] = v;
    const p = new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      setTimeout(() => { this.pending.delete(id); rej(new Error("tab timeout")); }, 30000);
    });
    ws.send(JSON.stringify({
      id, method: req.method, url: req.url.replace(/^https?:\/\/[^/]+/, ""),
      headers, body_b64: ab64(body),
    }));

    try {
      const r = await p; // {status, headers, body_b64}
      return new Response(b64ab(r.body_b64), { status: r.status, headers: r.headers });
    } catch (e) {
      return new Response(String(e), { status: 504 });
    }
  }

  // hibernation-friendly handlers (no need to keep `ws` in memory)
  async webSocketMessage(ws, msg) {
    if (typeof msg !== "string") return;
    const m = JSON.parse(msg);
    const entry = this.pending.get(m.id);
    if (entry) { this.pending.delete(m.id); entry.res(m); }
  }
  webSocketError(ws) {}
  webSocketClose(ws) {}
}

const ab64 = (buf) => { let s = ""; const u8 = new Uint8Array(buf), C = 0x8000;
  for (let i = 0; i < u8.length; i += C) s += String.fromCharCode.apply(null, u8.subarray(i, i + C));
  return btoa(s); };
const b64ab = (b64) => { const s = atob(b64), u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return u8; };
