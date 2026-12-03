// setup.js -- one-time publisher step. Creates the OAuth client through the
// Cloudflare API (the dashboard form cannot be prefilled), then stores its public
// client ID for publish.js. The API token is used once and never persisted.

const $ = (id) => document.getElementById(id);
const STORE = "wiki3.publish";
const SCOPES = ["workers-scripts.write", "workers-scripts.read", "account-settings.read"];

const origin = location.origin;
const redirectUri = origin + "/host/oauth-callback";

$("client-uri").textContent = origin;
$("redirect-uri").textContent = redirectUri;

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
    const accounts = await relay("/accounts", { headers: auth });
    const account = accounts[0];
    if (!account) throw new Error("This token cannot see any account.");

    const client = await relay(`/oauth-client?account=${account.id}`, {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({
        client_name: "Wiki3 Publish",
        client_uri: origin,
        grant_types: ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        redirect_uris: [redirectUri],
        scopes: SCOPES,
      }),
    });

    const clientId = client.client_id || client.id;
    const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
    localStorage.setItem(STORE, JSON.stringify({ ...saved, clientId }));

    $("token").value = "";
    const result = $("result");
    result.replaceChildren();
    const p = document.createElement("p");
    p.append("Client created: ");
    const code = document.createElement("code");
    code.textContent = clientId;
    p.append(code);
    result.append(p);

    const next = document.createElement("p");
    const link = document.createElement("a");
    link.href = "./";
    link.textContent = "Back to the control page to publish →";
    next.append(link);
    result.append(next);

    setStatus("Done. Visitors now see a single Publish button.");
  } catch (e) {
    setStatus(
      `${e.message} — the token needs Account → OAuth Clients → Edit.`,
      true,
    );
  } finally {
    button.disabled = false;
  }
});
