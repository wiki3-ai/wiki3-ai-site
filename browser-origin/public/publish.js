// publish.js -- the control page's UI.
//
// The engine (./engine.js) does the work: it stores the bytes, uploads the blobs the
// server is missing, and deploys a Worker that indexes them. This file owns only the
// form, the status line and the request log, so the page and the JupyterLite extension
// cannot drift apart in behaviour.

import { snapshot, storeStats, store } from "./origin.js";
import {
  DEFAULT_SCOPES, forgetToken, listAccounts, publishSite, readConfig, saveConfig,
} from "./engine.js";

const $ = (id) => document.getElementById(id);

function log(message) {
  const el = $("log");
  if (!el) return;
  el.value += `${new Date().toLocaleTimeString()} ${message}\n`;
  el.scrollTop = el.scrollHeight;
}

function setStatus(text, isError = false, link) {
  const el = $("publish-status");
  el.replaceChildren();
  el.append(text);
  if (link) {
    const a = document.createElement("a");
    a.href = link.href;
    a.textContent = link.label;
    a.target = "_blank";
    a.rel = "noopener";
    el.append(" ", a);
  }
  el.dataset.state = isError ? "error" : "ok";
}

// The form is the saved config with whatever was typed over it; nothing is read from
// the inputs until a publish starts.
function config() {
  const query = new URLSearchParams(location.search).get("client_id") || "";
  const saved = readConfig();
  return {
    clientId: $("client-id").value.trim() || query || saved.clientId || "",
    scopes: $("scopes").value.trim() || DEFAULT_SCOPES,
    workerName: $("worker-name").value.trim() || "wiki3-site",
    domain: $("site-domain")?.value.trim().toLowerCase() || "",
    zone: $("site-zone")?.value.trim().toLowerCase() || "wiki3.dev",
    accountId: $("account")?.value || saved.accountId || "",
  };
}

function persist() {
  const { clientId, workerName, domain, zone } = config();
  // ids and hostnames only, never tokens
  saveConfig({ clientId, workerName, domain, zone });
}

function showResult(url) {
  const el = $("publish-result");
  el.replaceChildren();
  const link = document.createElement("a");
  link.href = url || "https://dash.cloudflare.com/?to=/:account/workers-and-pages";
  link.textContent = url || "Open Workers & Pages";
  link.target = "_blank";
  link.rel = "noopener";
  el.append(link);
}

// The account is only a choice when the token can see more than one; an account-scoped
// token cannot list accounts at all, so the saved id is used instead.
async function fillAccounts() {
  const select = $("account");
  const saved = readConfig().accountId;
  const accounts = await listAccounts();
  select.replaceChildren();
  for (const account of accounts) {
    const option = document.createElement("option");
    option.value = account.id;
    option.textContent = account.name || account.id;
    select.append(option);
  }
  select.hidden = accounts.length < 2;
  if (saved && accounts.some((account) => account.id === saved)) select.value = saved;
}

async function publish() {
  const button = $("publish");
  button.disabled = true;
  try {
    persist();
    const files = await snapshot();
    if (!files.length) throw new Error("Mount a folder first — there is nothing to publish.");
    const stats = await storeStats();

    const result = await publishSite({
      files,
      options: { ...config(), store },
      onStatus: (text) => setStatus(text),
      onLog: log,
    });

    showResult(result.url);
    setStatus(
      `Published “${result.workerName}” to ${result.account} — ${stats.files} file(s), ` +
      `${result.blobs} unique blob(s), ${result.uploaded} new upload(s)` +
      (result.mode === "manifest" ? "." : ", shipped as inline files.") +
      (result.domainError ? ` ${result.domainError}` : ""),
      !!result.domainError,
    );
  } catch (error) {
    const message = String(error.message || error);
    log(`publish failed: ${message}`);
    // Both "no client" and "bad client" are fixed by the same one-time page.
    const needsSetup = /client/i.test(message);
    setStatus(message, true, needsSetup ? { href: "/wiki3/setup", label: "Open publisher setup ↗" } : undefined);
    forgetToken();
  } finally {
    button.disabled = false;
  }
}

// This module imports origin.js, which opens OPFS with a top-level await. That can
// finish after DOMContentLoaded has already fired, so wiring the UI from a
// DOMContentLoaded listener silently missed it and Publish did nothing.
function boot() {
  $("callback-url").textContent = `${location.origin}/host/oauth-callback`;

  const saved = readConfig();
  const query = new URLSearchParams(location.search).get("client_id") || "";
  $("client-id").value = query || saved.clientId || "";
  if (saved.workerName) $("worker-name").value = saved.workerName;
  if (saved.domain && $("site-domain")) $("site-domain").value = saved.domain;
  if (saved.zone && $("site-zone")) $("site-zone").value = saved.zone;

  if (!saved.clientId && !query) {
    setStatus("Publisher setup pending: create the OAuth client once →", false, {
      href: "/wiki3/setup",
      label: "Open publisher setup ↗",
    });
  }

  for (const id of ["client-id", "worker-name", "scopes", "site-domain", "site-zone"]) {
    $(id).addEventListener("change", persist);
  }
  $("account").addEventListener("change", () => saveConfig({ accountId: $("account").value }));
  $("publish").addEventListener("click", publish);

  void fillAccounts();
}

if (document.readyState === "loading") window.addEventListener("DOMContentLoaded", boot);
else boot();

// origin.js hands the store to backup.js; publishing a single page needs it too.
export { store };
