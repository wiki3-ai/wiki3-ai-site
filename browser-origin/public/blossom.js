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

// Upload every blob the server does not already have. Resolves with counts rather than
// throwing, so a partial backup still reports what happened.
export async function backup({ store, server = "/blossom", signer, onProgress } = {}) {
  const base = (server || "/blossom").replace(/\/+$/, "");
  const who = signer || (await getSigner());
  const unique = await store.uniqueHashes();

  let uploaded = 0;
  let present = 0;
  const failures = [];

  for (const [hash, info] of unique) {
    onProgress?.({ done: uploaded + present, total: unique.size, hash });
    try {
      const head = await fetch(`${base}/${hash}`, { method: "HEAD" });
      if (head.ok) {
        present++;
        continue;
      }
      const bytes = await store.read(hash);
      if (!bytes) {
        failures.push([hash, "not in local storage"]);
        continue;
      }
      const response = await fetch(`${base}/upload`, {
        method: "PUT",
        headers: {
          authorization: await authorised(who, hash, "upload"),
          "content-type": info.type || "application/octet-stream",
        },
        body: bytes,
      });
      if (response.ok) uploaded++;
      else failures.push([hash, `${response.status} ${(await response.text()).slice(0, 120)}`]);
    } catch (e) {
      failures.push([hash, String(e)]);
    }
  }

  return { total: unique.size, uploaded, present, failures, pubkey: who.pubkey, source: who.source };
}
