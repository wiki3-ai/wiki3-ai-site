// blossom.js -- push the tab's blobs to a Blossom server.
//
// The tab already stores everything content-addressed (see blobs.js), so "backing up"
// is: ask the server which hashes it is missing, then upload only those. That is also
// why re-publishing an edited page is cheap — changed files are the only new blobs.
//
// Writes need a Nostr key (BUD-11): a kind 24242 event naming the action, the blob hash
// and an expiry. We use `window.nostr` when an extension provides it, and otherwise a
// key generated once for this origin.

import { sha256Hex } from "./blobs.js";

const KEY_SLOT = "wiki3.blossom.secret";
const NOBLE = "https://esm.sh/@noble/curves@2/secp256k1";

const bytesToHex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, "0")).join("");
const hexToBytes = (hex) => Uint8Array.from(hex.match(/../g) || [], (pair) => parseInt(pair, 16));
const base64url = (text) =>
  btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

let schnorrModule;
async function schnorr() {
  if (!schnorrModule) {
    const mod = await import(NOBLE);
    schnorrModule = mod.schnorr || mod.secp256k1?.schnorr || mod.default?.schnorr;
    if (!schnorrModule) throw new Error("could not load secp256k1 for local signing");
  }
  return schnorrModule;
}

// NIP-01 id: sha256 of the canonical JSON array. Kept here rather than pulled from a
// library, since this is the only event type the page ever builds.
async function eventId(event) {
  const serialized = JSON.stringify([0, event.pubkey, event.created_at, event.kind, event.tags, event.content]);
  return sha256Hex(new TextEncoder().encode(serialized));
}

async function extensionSigner() {
  const pubkey = await window.nostr.getPublicKey();
  return { pubkey, source: "extension", sign: (template) => window.nostr.signEvent(template) };
}

async function localSigner() {
  let secret = localStorage.getItem(KEY_SLOT);
  if (!secret) {
    secret = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    localStorage.setItem(KEY_SLOT, secret);
  }
  const { sign, getPublicKey } = await schnorr();
  const key = hexToBytes(secret);
  const pubkey = bytesToHex(getPublicKey(key));
  return {
    pubkey,
    source: "local",
    async sign(template) {
      const event = { ...template, pubkey };
      event.id = await eventId(event);
      event.sig = bytesToHex(await sign(hexToBytes(event.id), key));
      return event;
    },
  };
}

// Whatever identity this browser has: a NIP-07 extension, else a key kept for this origin.
export async function getSigner() {
  if (window.nostr?.signEvent && window.nostr.getPublicKey) {
    try {
      return await extensionSigner();
    } catch {
      // Extension present but locked or refusing; fall through to the local key.
    }
  }
  return localSigner();
}

export function forgetLocalKey() {
  localStorage.removeItem(KEY_SLOT);
}

// publish.js keeps the Cloudflare access token here after consent; a ticket minted
// from it is what lets a user pick up on another browser without a local key.
const CF_TOKEN_SLOT = "wiki3.publish.token";
let cachedTicket = null;

async function cloudflareTicket(base) {
  if (cachedTicket && cachedTicket.expires > Math.floor(Date.now() / 1000) + 60) return cachedTicket.ticket;
  let token = null;
  try { token = sessionStorage.getItem(CF_TOKEN_SLOT); } catch { return null; }
  if (!token) return null;
  let res;
  try {
    res = await fetch(`${base}/ticket`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
  } catch (error) {
    // Offline, or the relay is down. Signing in again would not fix that, so say so
    // rather than reporting a missing session.
    throw new Error(`could not reach the ticket endpoint: ${error.message}`);
  }
  if (res.status === 401 || res.status === 403) {
    // The session token is no longer good. Null means "no usable session", which is
    // what tells the caller to ask for consent again.
    return null;
  }
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(`the ticket request failed (${res.status}${detail.message ? `: ${detail.message}` : ""})`);
  }
  cachedTicket = await res.json();
  return cachedTicket.ticket;
}

export function forgetTicket() {
  cachedTicket = null;
}

/**
 * A short-lived write credential minted from the Cloudflare session.
 *
 * Any write that should be "done by whoever holds this account's Cloudflare auth" uses
 * this: the server verifies the token against api.cloudflare.com and reads the identity
 * from it, so the client cannot claim to be someone else.
 */
export async function sessionTicket(server = "/blossom") {
  return cloudflareTicket((server || "/blossom").replace(/\/+$/, ""));
}

const authorised = (signer, hash, action) =>
  signer.sign({
    kind: 24242,
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ["t", action],
      ["x", hash],
      ["expiration", String(Math.floor(Date.now() / 1000) + 300)],
    ],
    content: action === "upload" ? "Upload" : "Delete",
  }).then((event) => `Nostr ${base64url(JSON.stringify(event))}`);

// A signed event that carries no blob hash, for actions about the server itself.
const authoriseServer = (signer, action) =>
  signer.sign({
    kind: 24242,
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ["t", action],
      ["expiration", String(Math.floor(Date.now() / 1000) + 300)],
    ],
    content: "Server authorization",
  }).then((event) => `Nostr ${base64url(JSON.stringify(event))}`);

// Who may write to this server: an empty list means anyone with a valid signature.
export async function writeAllowList(server = "/blossom") {
  const base = (server || "/blossom").replace(/\/+$/, "");
  const res = await fetch(`${base}/allow`);
  if (!res.ok) return { locked: false, pubkeys: [], error: `allow list unavailable (${res.status})` };
  return res.json();
}

// Lock the server to this browser's key. First writer wins, so this is the step that
// turns a shared PoC bucket into one only you can upload to.
export async function lockServer({ server = "/blossom", signer } = {}) {
  const base = (server || "/blossom").replace(/\/+$/, "");
  const who = signer || (await getSigner());
  const res = await fetch(`${base}/allow`, {
    method: "POST",
    headers: { authorization: await authoriseServer(who, "allow") },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || `could not lock the server (${res.status})`);
  return data;
}

// Which of these blobs the server does not have, in one request.
//
// The alternative -- a HEAD per blob -- is a round trip per file, which is the entire
// cost of republishing a site: the bytes are already deduped, so all that happens is
// asking "have you got this?" a thousand times. Returns null when the server does not
// answer (older deployment), and the caller falls back to HEADs.
async function absentHashes(base, hashes) {
  if (!hashes.length) return new Set();
  try {
    const response = await fetch(`${base}/missing`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hashes }),
    });
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    if (!Array.isArray(data?.missing)) return null;
    return new Set(data.missing);
  } catch {
    return null;
  }
}

// Upload every blob the server does not already have. Resolves with counts rather than
// throwing, so a partial backup still reports what happened.
//
// `hashes` narrows the upload to the blobs of one publish (hash -> { size, type }). Without
// it the whole store goes, which is what a backup of the mounted site wants and what
// publishing a single page does not: the store also holds the tooling's own leftovers.
//
// `load` supplies the bytes for a hash when they are not in the store -- a republish that
// only read the pages that changed still has to be able to send one that went missing.
export async function backup({ store, server = "/blossom", signer, onProgress, lock = false, hashes, load } = {}) {
  const base = (server || "/blossom").replace(/\/+$/, "");
  const unique = hashes || (await store.uniqueHashes());

  // Cloudflare login first: it is the identity that works from any browser. The
  // local Nostr key is the fallback when there is no session (a manual backup).
  const ticket = await cloudflareTicket(base).catch(() => null);
  const who = ticket ? { pubkey: null, source: "cloudflare" } : (signer || (await getSigner()));

  let locked = null;
  if (lock) {
    try {
      locked = await lockServer({ server: base, signer: who });
    } catch (e) {
      throw new Error(`The blob server is locked to another key: ${e.message}`);
    }
  }

  let uploaded = 0;
  let present = 0;
  const failures = [];

  // A publish of a fresh site is one HEAD+PUT per blob; doing that serially made a
  // 30-file site take half a minute. Four in flight keeps the bucket from complaining
  // while still finishing quickly. The HEADs are gone entirely when the server can answer
  // "what is missing" in one call.
  const entries = [...unique];
  const absent = await absentHashes(base, entries.map(([hash]) => hash));
  let checked = 0;
  let cursor = 0;

  const send = async () => {
    while (cursor < entries.length) {
      const [hash, info] = entries[cursor++];
      checked++;
      onProgress?.({ done: checked, total: entries.length, hash });
      try {
        // Present means "the server told us, or it told us it has it".
        const known = absent ? !absent.has(hash) : (await fetch(`${base}/${hash}`, { method: "HEAD" })).ok;
        if (known) {
          present++;
          continue;
        }
        const bytes = load ? await load(hash) : await store.read(hash);
        if (!bytes) {
          failures.push([hash, "not in local storage"]);
          continue;
        }
        const response = await fetch(`${base}/upload`, {
          method: "PUT",
          headers: {
            authorization: ticket ? `Ticket ${ticket}` : await authorised(who, hash, "upload"),
            "content-type": info.type || "application/octet-stream",
          },
          body: bytes,
        });
        if (response.ok) uploaded++;
        else failures.push([hash, `${response.status} ${(await response.text()).slice(0, 240)}`]);
      } catch (e) {
        failures.push([hash, String(e)]);
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(4, entries.length) }, send));

  return { total: unique.size, uploaded, present, failures, pubkey: who.pubkey, source: who.source, locked };
}
