// setup.js -- one-time publisher step. Cloudflare's API token permissions do not
// include OAuth clients (it is an account role, "OAuth Client Write"), so the client
// is created in the dashboard. This page only derives the values and stores the
// resulting public client ID for publish.js.

const $ = (id) => document.getElementById(id);
const STORE = "wiki3.publish";

const origin = location.origin;
const redirectUri = origin + "/host/oauth-callback";

$("client-uri").textContent = origin;
$("redirect-uri").textContent = redirectUri;

const saved = JSON.parse(localStorage.getItem(STORE) || "{}");
if (saved.clientId) $("client-id").value = saved.clientId;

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
        scopes: ["workers-scripts.write", "workers-scripts.read", "account-settings.read"],
      }),
    });

    const clientId = client.client_id || client.id;
    $("client-id").value = clientId;
    localStorage.setItem(STORE, JSON.stringify({ ...saved, clientId }));
    $("token").value = "";
    setStatus("Client created and saved. The Publish button is ready.");
  } catch (e) {
    setStatus(`${e.message} — the token needs Account → OAuth Client Write.`, true);
  } finally {
    button.disabled = false;
  }
});

$("save").addEventListener("click", () => {
  const clientId = $("client-id").value.trim();
  if (!clientId) return setStatus("Paste the client ID from the OAuth clients page.", true);

  localStorage.setItem(STORE, JSON.stringify({ ...saved, clientId }));
  setStatus("Saved. The Publish button on the control page is ready.");
});
