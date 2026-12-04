// backup.js -- wires the "Back up blobs" button to blossom.js.
//
// The interesting part is that it only ever uploads what the server is missing, so
// pressing it twice is free and pressing it after an edit sends only the edited files.
import { backup, getSigner } from "./blossom.js";
import { store } from "./origin.js";

const $ = (id) => document.getElementById(id);
const SERVER_SLOT = "wiki3.blossom.server";

function setStatus(text, state) {
  const element = $("blossom-status");
  if (!element) return;
  element.textContent = text;
  if (state) element.dataset.state = state;
  else delete element.dataset.state;
}

const serverInput = $("blossom-server");
if (serverInput) {
  serverInput.value = localStorage.getItem(SERVER_SLOT) || `${location.origin}/blossom`;
  serverInput.addEventListener("change", () => {
    localStorage.setItem(SERVER_SLOT, serverInput.value.trim());
  });
}

$("blossom-backup")?.addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  setStatus("checking…");

  try {
    const signer = await getSigner();
    const pubkeyField = $("blossom-pubkey");
    if (pubkeyField) {
      // A Cloudflare session outranks the local key: it works from any browser.
      pubkeyField.value = sessionStorage.getItem("wiki3.publish.token")
        ? `cloudflare session (${signer.pubkey.slice(0, 12)}… as fallback)`
        : `${signer.pubkey} (local key)`;
    }

    const server = (serverInput?.value || "").trim() || `${location.origin}/blossom`;
    const result = await backup({
      store,
      server,
      signer,
      onProgress: ({ done, total }) => setStatus(`${done}/${total} checked…`),
    });

    const summary = `${result.uploaded} uploaded, ${result.present} already there`;
    if (result.failures.length) {
      setStatus(`backup incomplete — ${summary}, ${result.failures.length} failed`, "error");
      console.warn("blossom backup failures", result.failures);
    } else if (result.total === 0) {
      setStatus("nothing to back up yet — mount a folder first");
    } else {
      setStatus(`backed up ${result.total} unique blob(s): ${summary}`, "ok");
    }
  } catch (e) {
    setStatus(`backup failed: ${e.message || e}`, "error");
  } finally {
    button.disabled = false;
  }
});
