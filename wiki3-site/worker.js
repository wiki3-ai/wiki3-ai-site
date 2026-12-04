// The wiki3.ai site worker.
//
// One origin does three jobs, and they have to be on the same origin:
//   1. `/` serves the JupyterLite build from ./docs (the [assets] binding).
//   2. `/host/api/*` relays Cloudflare API calls, because api.cloudflare.com sends no
//      CORS headers and the browser therefore cannot call it directly.
//   3. `/blossom/*` is the content-addressed blob store the published sites read from.
//
// The publish engine itself runs in the page (the jupyterlab-publish extension), so this
// file is deliberately thin: it exists to give that page a same-origin API and somewhere
// for blobs to live.

import originWorker, { publishApi } from "../browser-origin/worker.js";
import { verifyEvent } from "../browser-origin/verify.js";
import { BLOSSOM_PREFIX } from "../browser-origin/blossom.js";
import { blossomRoute } from "../browser-origin/blossom-r2.js";

// The OAuth popup lands here. Cloudflare redirects with `?code=…&state=…`, and the page
// hands them to the window that opened it; nothing is stored.
const CALLBACK = `<!doctype html>
<html><head><meta charset="utf-8"><title>Cloudflare consent — returning to the editor</title>
<style>body{font-family:system-ui;margin:2rem;max-width:32rem;line-height:1.5}code{overflow-wrap:anywhere}</style>
</head><body>
<p id="msg">Finishing sign-in…</p>
<script>
  const params = new URLSearchParams(location.search);
  const payload = {
    type: "wiki3-oauth",
    code: params.get("code") || undefined,
    state: params.get("state") || undefined,
    error: params.get("error") || undefined,
    error_description: params.get("error_description") || undefined,
  };
  if (window.opener) {
    window.opener.postMessage(payload, location.origin);
    document.getElementById("msg").textContent = payload.error
      ? "Authorization failed: " + params.get("error_description")
      : "Signed in. You can close this window.";
    if (!payload.error) setTimeout(() => window.close(), 600);
  } else {
    document.getElementById("msg").textContent =
      "Open this page from Publish; there is nothing to do here.";
  }
</script>
</body></html>`;

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);

    // Cloudflare's API has no CORS headers, so every call the page makes comes through
    // here. Same relay as the PoC; the routes are documented in browser-origin/README.md.
    if (url.pathname.startsWith("/host/api/")) return publishApi(req, url);

    if (url.pathname === "/host/oauth-callback") {
      return new Response(CALLBACK, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }

    if (url.pathname === BLOSSOM_PREFIX || url.pathname.startsWith(BLOSSOM_PREFIX + "/")) {
      return blossomRoute(req, env, ctx, url, verifyEvent);
    }

    return env.SITE.fetch(req);
  },

  // Expired blobs are filtered on read; this frees the bytes.
  async scheduled(controller, env, ctx) {
    return originWorker.scheduled(controller, env, ctx);
  },
};
