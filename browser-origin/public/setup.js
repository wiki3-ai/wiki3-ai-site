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

$("save").addEventListener("click", () => {
  const clientId = $("client-id").value.trim();
  if (!clientId) return setStatus("Paste the client ID from the OAuth clients page.", true);

  localStorage.setItem(STORE, JSON.stringify({ ...saved, clientId }));
  setStatus("Saved. The Publish button on the control page is ready.");
});
