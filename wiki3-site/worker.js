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
import {
  currentPointer,
  promotePointer,
  publishPointer,
  serveContent,
  siteOf,
} from "./content.js";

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

// Registering an OAuth client needs the "OAuth Client Write" account role, which an API
// token can carry but a browser session cannot be granted. So this is the one step that
// involves pasting a token: it creates the client (or picks an existing one), and the
// only thing it keeps is the public client ID.
const SETUP = `<!doctype html>
<html><head><meta charset="utf-8"><title>Publisher setup — wiki3</title>
<style>
 body{font-family:system-ui;margin:0;padding:2rem;max-width:40rem;line-height:1.5;color:#111}
 h1{font-size:1.2rem;margin:0 0 .25rem} p.lede{opacity:.75;margin:0 0 1.5rem}
 label{display:block;font-size:.85rem;margin:1rem 0 .25rem;font-weight:600}
 input{width:100%;padding:.45rem .55rem;border:1px solid #ccc;border-radius:5px;font:inherit}
 .hint{font-size:.8rem;opacity:.7;margin:.25rem 0 0}
 button{margin:.75rem .5rem 0 0;padding:.45rem 1rem;border:1px solid #bbb;border-radius:5px;
        background:#f4f4f4;font:inherit;cursor:pointer}
 button.primary{background:#176b4a;border-color:#176b4a;color:#fff}
 button[disabled]{opacity:.5;cursor:progress}
 code{overflow-wrap:anywhere;background:#f6f6f6;padding:.1rem .3rem;border-radius:3px}
 #status{margin-top:1rem;font-size:.9rem} #status[data-state=error]{color:#a11}
 #clients div{border-top:1px solid #eee;padding:.6rem 0;font-size:.85rem}
</style></head><body>
<h1>Publisher setup</h1>
<p class="lede">One time. Creates the OAuth client this site publishes with, and stores its
public ID in this browser. Nothing secret is kept.</p>

<label for="token">Cloudflare API token <span class="hint">(permission: Account → OAuth Clients → Edit)</span></label>
<input id="token" type="password" autocomplete="off" spellcheck="false" placeholder="paste a token">

<label for="account">Account ID</label>
<input id="account" autocomplete="off" spellcheck="false" placeholder="32 hex characters">
<p class="hint">Needed when the token is scoped to one account, which is normal.</p>

<div>
  <button id="create" class="primary" type="button">Create the client</button>
  <button id="list" type="button">List existing clients</button>
  <button id="save" type="button">Save a client ID by hand</button>
</div>

<label for="client">Client ID</label>
<input id="client" autocomplete="off" spellcheck="false" placeholder="32 hex characters">
<p class="hint">Redirect URI for this origin: <code id="redirect"></code></p>

<p id="status" role="status"></p>
<div id="clients"></div>

<script>
  const \$ = (id) => document.getElementById(id);
  const KEY = "wiki3.publish";
  const isId = (s) => /^[0-9a-f]{32}\$/i.test(s);
  const saved = JSON.parse(localStorage.getItem(KEY) || "{}");

  \$("redirect").textContent = location.origin + "/host/oauth-callback";
  \$("client").value = saved.clientId || "";
  \$("account").value = saved.accountId || "";

  function setStatus(text, isError) {
    \$("status").textContent = text;
    \$("status").dataset.state = isError ? "error" : "ok";
  }

  async function relay(path, init) {
    const res = await fetch("/host/api" + path, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      const detail = (data.errors || []).map((e) => e.message).join("; ");
      throw new Error(detail || data.error || "request failed (" + res.status + ")");
    }
    return data.result;
  }

  const auth = () => ({ authorization: "Bearer " + \$("token").value.trim() });

  async function accountId() {
    const typed = \$("account").value.trim();
    if (isId(typed)) return typed;
    const accounts = await relay("/accounts", { headers: auth() }).catch(() => []);
    return accounts[0]?.id || "";
  }

  function keep(patch) {
    // Re-read rather than reuse the snapshot above: two saves in a row must not drop
    // the account ID the first one stored.
    let current = {};
    try { current = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (error) { current = {}; }
    localStorage.setItem(KEY, JSON.stringify({ ...current, ...patch }));
    Object.assign(saved, patch);
  }

  \$("create").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    setStatus("Creating the OAuth client…");
    try {
      const account = await accountId();
      if (!account) throw new Error("Enter your Account ID — a token scoped to one account cannot list them.");
      const client = await relay("/oauth-client?account=" + account, {
        method: "POST",
        headers: { ...auth(), "content-type": "application/json" },
        body: JSON.stringify({
          // The host belongs in the name. Four clients all called "wiki3 publish" cannot be
          // told apart in the console, and the callback URI is the only thing that
          // distinguishes them.
          client_name: "Wiki3 Publish — " + location.host,
          client_uri: location.origin,
          grant_types: ["authorization_code"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          redirect_uris: [location.origin + "/host/oauth-callback"],
          scopes: ["workers-scripts.write", "workers-scripts.read", "account-settings.read"],
        }),
      });
      const clientId = client.client_id || client.id;
      \$("client").value = clientId;
      keep({ clientId, accountId: account });
      \$("token").value = "";
      const scopes = client.scopes || [];
      setStatus(scopes.length
        ? "Created " + clientId + " with " + scopes.length + " scope(s). Press Publish in the editor."
        : "Created " + clientId + " but with 0 scopes — open it in OAuth clients, add the three scopes, save.",
        !scopes.length);
    } catch (error) {
      setStatus(String(error.message || error), true);
    } finally {
      button.disabled = false;
    }
  });

  \$("list").addEventListener("click", async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    const list = \$("clients");
    list.replaceChildren();
    setStatus("Listing clients…");
    try {
      const account = await accountId();
      if (!account) throw new Error("Enter your Account ID — a token scoped to one account cannot list them.");
      const clients = (await relay("/oauth-clients?account=" + account, { headers: auth() })) || [];
      if (!clients.length) {
        setStatus("No clients exist in this account yet — create one above.");
        return;
      }
      for (const client of clients) {
        const row = document.createElement("div");
        const id = client.client_id || client.id;
        const redirects = client.redirect_uris || [];
        const hosts = redirects.map((uri) => {
          try { return new URL(uri).host; } catch (error) { return ""; }
        }).filter((host, index, all) => host && all.indexOf(host) === index);
        // The question being asked is "which of these is the one for this page", so the
        // client whose callback matches this origin says so, in words, and comes first.
        const mine = redirects.indexOf(location.origin + "/host/oauth-callback") >= 0;
        const inUse = id === saved.clientId;
        const name = document.createElement("span");
        name.textContent = (mine ? "This site — " : (hosts[0] || "Other host") + " — ") +
          (client.client_name || "(unnamed)") + " — ";
        const code = document.createElement("code");
        code.textContent = id;
        const detail = document.createElement("span");
        detail.style.opacity = ".75";
        detail.textContent = redirects.length
          ? " — callback: " + hosts.join(", ") + (mine ? "" : " (not this host)")
          : " — no callback URI, so it cannot be used";
        const pick = document.createElement("button");
        pick.type = "button";
        pick.textContent = inUse ? "In use" : "Use this";
        pick.disabled = inUse;
        pick.style.cssText = "margin:0 0 0 .5rem;padding:.15rem .6rem";
        pick.addEventListener("click", () => {
          \$("client").value = id;
          keep({ clientId: id, accountId: account });
          setStatus("Saved " + (client.client_name || id) + ". Press Publish in the editor.");
        });
        row.append(name, code, detail, pick);
        if (mine) list.prepend(row);
        else list.append(row);
      }
      setStatus("Found " + clients.length + " client(s). The one this host needs has callback " +
        location.origin + "/host/oauth-callback" + (saved.clientId ? "; in use: " + saved.clientId : ""));
    } catch (error) {
      setStatus(String(error.message || error), true);
    } finally {
      button.disabled = false;
    }
  });

  \$("save").addEventListener("click", () => {
    const clientId = \$("client").value.trim();
    if (!isId(clientId)) return setStatus("That is not a client ID — 32 hex characters, not a name.", true);
    keep({ clientId, accountId: isId(\$("account").value.trim()) ? \$("account").value.trim() : saved.accountId });
    setStatus("Saved. Press Publish in the editor.");
  });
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

    // One-time publisher setup, served here rather than as a static file so that the
    // redirect URI it registers is always this origin's.
    if (url.pathname === "/wiki3/setup") {
      return new Response(SETUP, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }

    if (url.pathname === BLOSSOM_PREFIX || url.pathname.startsWith(BLOSSOM_PREFIX + "/")) {
      return blossomRoute(req, env, ctx, url, verifyEvent);
    }

    // The site's own content: pages and notebooks live in the bucket, and who may change
    // them is decided by the Cloudflare account doing the changing.
    if (url.pathname === "/site/current") {
      // Which site: the drafting host moves the draft, the published host the published
      // one, and `?site=` lets the editor promote a tree from where it is editing.
      const site = siteOf(url, url.searchParams.get("site"));
      if (req.method === "GET") {
        return new Response(JSON.stringify(await currentPointer(env, site)), {
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        });
      }
      if (req.method === "PUT") return publishPointer(req, env, verifyEvent, site);
      return new Response("GET or PUT only\n", { status: 405, headers: { allow: "GET, PUT" } });
    }
    // Promote the draft: one key copied, because the pages are already in the bucket.
    if (url.pathname === "/site/promote") {
      if (req.method !== "POST") {
        return new Response("POST only\n", { status: 405, headers: { allow: "POST" } });
      }
      return promotePointer(req, env, verifyEvent);
    }

    // The editor belongs to the drafting host and to no other. A second editor origin is a
    // second drive in a different browser storage, which can drift from the one that is
    // synced, and the published Worker holds no ticket secret, so a sync here could only
    // fail after asking for consent. So `/lab` is sent where it is meant to run, with the
    // path and query intact -- `?wiki3=publish` from a published page still works.
    const drafting = String(env.DRAFT_ORIGIN || "").replace(/\/+$/, "");
    if (drafting && (url.pathname === "/lab" || url.pathname.startsWith("/lab/"))) {
      try {
        if (new URL(drafting).host !== url.host) {
          return Response.redirect(drafting + url.pathname + url.search, 302);
        }
      } catch (error) {
        // A malformed DRAFT_ORIGIN must not take the site down; the editor serves as usual.
      }
    }

    const published = await serveContent(req, env, url, siteOf(url));
    if (published) return published;

    return env.SITE.fetch(req);
  },

  // Expired blobs are filtered on read; this frees the bytes.
  async scheduled(controller, env, ctx) {
    return originWorker.scheduled(controller, env, ctx);
  },
};
