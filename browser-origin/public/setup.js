// setup.js -- one-time publisher step. Cloudflare's API token permissions do not
// include OAuth clients (it is an account role, "OAuth Client Write"), so the client
// is created in the dashboard. This page only derives the values and stores the
// resulting public client ID for publish.js.

const $ = (id) => document.getElementById(id);
const STORE = "wiki3.publish";

// Deployment-specific default; change when deploying this for another account.
const DEFAULT_ACCOUNT_ID = "2ade9b65542e01b468b8ecb5f446ae80";

// Cloudflare OAuth client IDs are 32-character hex strings. Names such as
// "browser-origin" otherwise sail through to an invalid_client error page.
const looksLikeClientId = (s) => /^[0-9a-f]{32}$/i.test(s);
const looksLikeAccountId = (s) => /^[0-9a-f]{32}$/i.test(s);

const origin = location.origin;
const redirectUri = origin + "/host/oauth-callback";

$("client-uri").textContent = origin;
$("redirect-uri").textContent = redirectUri;

const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
if (saved.clientId && !looksLikeClientId(saved.clientId)) {
  const bogus = saved.clientId;
  delete saved.clientId;
  localStorage.setItem(STORE, JSON.stringify(saved));
  setStatus(`Cleared the saved value "${bogus}" — it was not a client ID.`);
}
if (saved.clientId) $("client-id").value = saved.clientId;
$("account-id").value = saved.accountId || DEFAULT_ACCOUNT_ID;

function setStatus(text, isError = false) {
  const el = $("status");
  el.textContent = text;
  el.dataset.state = isError ? "error" : "ok";
}

async function relay(path, init = {}) {
  const res = await fetch("/host/api" + path, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    const detail = (data.errors || []).map((e) => e.message).join("; ");
    throw new Error(detail || data.error || `request failed (${res.status})`);
  }
  return data.result;
}

$("create").addEventListener("click", async () => {
  const token = $("token").value.trim();
  if (!token) return setStatus("Paste an API token first.", true);

  const button = $("create");
  button.disabled = true;
  setStatus("Creating the OAuth client…");

  try {
    const auth = { authorization: `Bearer ${token}` };

    // Use the typed account when valid; otherwise ask the API, which only works
    // for tokens that can see the account list.
    let accountId = $("account-id").value.trim();
    if (!looksLikeAccountId(accountId)) {
      const accounts = await relay("/accounts", { headers: auth }).catch(() => []);
      accountId = accounts[0]?.id || "";
    }
    if (!accountId) {
      throw new Error("Enter your Account ID — an account-scoped token cannot list accounts");
    }

    const client = await relay(`/oauth-client?account=${accountId}`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({
        // The host is part of the name: four clients called "Wiki3 Publish" cannot be
        // told apart later, and the callback URI is the one thing that distinguishes them.
        client_name: `Wiki3 Publish — ${location.host}`,
        client_uri: origin,
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        redirect_uris: [redirectUri],
        scopes: ["workers-scripts.write", "workers-scripts.read", "account-settings.read"],
      }),
    });

    const clientId = client.client_id || client.id;
    const scopes = client.scopes || [];
    $("client-id").value = clientId;
    localStorage.setItem(STORE, JSON.stringify({ ...saved, clientId, accountId }));
    $("token").value = "";

    if (!scopes.length) {
      setStatus(
        `Client ${clientId} was created with 0 scopes, so consent will grant no permissions. ` +
        "Open it in OAuth clients, add the three scopes, and save.",
        true,
      );
    } else {
      setStatus(`Client created and saved (${clientId}) with ${scopes.length} scopes: ${scopes.join(", ")}.`);
    }
  } catch (e) {
    setStatus(String(e.message || e), true);
  } finally {
    button.disabled = false;
  }
});

$("save").addEventListener("click", () => {
  const clientId = $("client-id").value.trim();
  if (!clientId) return setStatus("Paste the client ID from the OAuth clients page.", true);
  if (!looksLikeClientId(clientId)) {
    return setStatus("That does not look like a client ID — it should be 32 hex characters, not a name.", true);
  }

  localStorage.setItem(STORE, JSON.stringify({ ...saved, clientId }));
  setStatus("Saved. The Publish button on the control page is ready.");
});

// Cloudflare answers an unknown client_id by redirecting consent to /oauth/error,
// which renders as "Page not found" — so a stale ID looks like a broken site. This
// lists what actually exists, and lets one of them be selected in a click.
$("list-clients").addEventListener("click", async () => {
  const token = $("token").value.trim();
  if (!token) return setStatus("Paste an API token above first.", true);

  const list = $("client-list");
  const button = $("list-clients");
  button.disabled = true;
  list.textContent = "Listing OAuth clients…";
  setStatus("");

  try {
    const auth = { authorization: `Bearer ${token}` };
    const account = await resolveAccount(auth);
    if (!account) throw new Error("Enter your Account ID — an account-scoped token cannot list accounts");

    const result = await relay(`/oauth-clients?account=${account}`, { headers: auth });
    const clients = result || [];
    if (!clients.length) {
      list.textContent = "No OAuth clients exist yet in this account — create one above.";
      return;
    }

    list.replaceChildren();
    const inUse = String(saved.clientId || "");
    // Newest first, and this host's client on top: the question being answered is
    // "which of these four is the one for the site I am looking at".
    const hostOf = (uri) => {
      try {
        return new URL(uri).host;
      } catch {
        return "";
      }
    };
    const mine = (client) => (client.redirect_uris || []).some((uri) => uri === redirectUri);
    const ordered = clients
      .map((client, index) => ({ client, index }))
      .sort((a, b) => Number(mine(b.client)) - Number(mine(a.client)) || a.index - b.index)
      .map((entry) => entry.client);

    for (const client of ordered) {
      const id = client.client_id || client.id;
      const redirects = client.redirect_uris || [];
      const hosts = [...new Set(redirects.map(hostOf).filter(Boolean))];
      const row = document.createElement("p");
      row.style.cssText = "margin:0 0 10px";
      if (mine(client)) row.dataset.site = "this";

      const label = document.createElement("strong");
      label.textContent = mine(client) ? "This site" : hosts[0] || "Other site";
      const name = document.createElement("span");
      name.textContent = ` — ${client.client_name || "(unnamed)"} — `;
      const code = document.createElement("code");
      code.textContent = id;
      const detail = document.createElement("span");
      detail.style.opacity = "0.8";
      detail.textContent = redirects.length
        ? ` — callback: ${hosts.join(", ")}${mine(client) ? "" : " (not this host)"}`
        : " — no callback URI, so it cannot be used";

      const pick = document.createElement("button");
      pick.type = "button";
      pick.textContent = id === inUse ? "In use" : "Use this";
      pick.disabled = id === inUse;
      pick.addEventListener("click", () => {
        $("client-id").value = id;
        localStorage.setItem(STORE, JSON.stringify({ ...saved, clientId: id, accountId: account }));
        setStatus(`Saved ${client.client_name || id}. Publish can use it now.`);
      });

      row.append(label, name, code, detail, document.createTextNode(" "), pick);
      list.append(row);
    }
    setStatus(
      `Found ${clients.length} client(s). The one this host needs has the callback ${redirectUri}.`,
    );
  } catch (e) {
    list.textContent = "";
    setStatus(String(e.message || e), true);
  } finally {
    button.disabled = false;
  }
});

// ---- blob bucket -----------------------------------------------------------
// The blob store's bucket is created here rather than with a CLI: the token above
// already has the permissions, and R2's own subscription is the only step Cloudflare
// refuses to expose over the API.

function setBucketStatus(text, isError = false) {
  const el = $("bucket-status");
  el.textContent = text;
  el.dataset.state = isError ? "error" : "ok";
}

// Account-scoped tokens cannot list accounts, so fall back to the field.
async function resolveAccount(auth) {
  const typed = $("account-id").value.trim();
  if (looksLikeAccountId(typed)) return typed;
  const accounts = await relay("/accounts", { headers: auth }).catch(() => []);
  return accounts[0]?.id || "";
}

$("create-bucket").addEventListener("click", async () => {
  const token = $("token").value.trim();
  if (!token) return setBucketStatus("Paste an API token above first.", true);

  const name = $("bucket").value.trim();
  const button = $("create-bucket");
  button.disabled = true;
  setBucketStatus(`Checking for "${name}"…`);

  try {
    const auth = { authorization: `Bearer ${token}` };
    const account = await resolveAccount(auth);
    if (!account) throw new Error("Enter your Account ID — an account-scoped token cannot list accounts");

    const listed = await relay(`/r2-buckets?account=${account}`, { headers: auth });
    if ((listed.buckets || []).some((bucket) => bucket.name === name)) {
      setBucketStatus(`Bucket "${name}" already exists — nothing to do.`);
      return;
    }

    setBucketStatus(`Creating "${name}"…`);
    await relay(`/r2-bucket?account=${account}&name=${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ name }),
    });
    setBucketStatus(`Bucket "${name}" created. The blob store can now be deployed.`);
  } catch (e) {
    const message = String(e.message || e);
    // R2 answers 10042 until the account completes the subscription checkout, which
    // has no API equivalent.
    if (/enable R2|10042/i.test(message)) {
      setBucketStatus(
        "R2 is not subscribed on this account yet. Open Storage & databases → R2, " +
        "complete the (free-tier) checkout, then press Create bucket again.",
        true,
      );
    } else {
      setBucketStatus(message, true);
    }
  } finally {
    button.disabled = false;
  }
});
