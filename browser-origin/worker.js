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
export default {
  async fetch(req, env) {
    const url = new URL(req.url);

    // Host UI lives on the worker itself, so the tab needs nothing local.
    if (url.pathname === "/host" || url.pathname.startsWith("/host/")) {
      return hostPage(req, env, url);
    }

    const doId = env.TUNNELS.idFromName(tunnelIdFor(url, env));
    const stub = env.TUNNELS.get(doId);
    // Forward the ORIGINAL request: rebuilding it as `new Request(req)` drops the
    // WebSocket upgrade state, breaking the tab's wss:// handshake.
    return stub.fetch(req);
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
