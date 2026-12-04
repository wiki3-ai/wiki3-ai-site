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

// ---- identities -------------------------------------------------------------
//
// Two credentials can write: a ticket minted from a Cloudflare session, and a Nostr key.
// The ticket needs an OAuth client and a TICKET_SECRET on the server; the key needs
// neither, which is why a site can be locked to a key instead. So the key has to be
// something a person can bring with them -- an nsec they already have, or one generated
// here and carried to the next browser -- and something they can read back.

// BIP-173 bech32, which is how NIP-19 spells npub/nsec. Small enough to live here, and
// the alternative is another CDN dependency for two functions.
const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values) {
  let chk = 1;
  for (const value of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) chk ^= BECH32_GEN[i];
  }
  return chk;
}

const hrpExpand = (hrp) =>
  [...hrp].map((c) => c.charCodeAt(0) >> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31));

function convertBits(bytes, from, to, pad) {
  let acc = 0;
  let bits = 0;
  const out = [];
  for (const byte of bytes) {
    acc = (acc << from) | byte;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >>> bits) & ((1 << to) - 1));
    }
  }
  if (pad && bits > 0) out.push((acc << (to - bits)) & ((1 << to) - 1));
  return out;
}

function bech32Encode(hrp, bytes) {
  const data = convertBits(bytes, 8, 5, true);
  const check = polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = [0, 1, 2, 3, 4, 5].map((i) => (check >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...data, ...checksum].map((d) => BECH32[d]).join("")}`;
}

function bech32Decode(text) {
  const value = String(text || "").trim().toLowerCase();
  const at = value.lastIndexOf("1");
  if (at < 1 || at + 7 > value.length) return null;
  const hrp = value.slice(0, at);
  const data = [...value.slice(at + 1)].map((c) => BECH32.indexOf(c));
  if (data.some((d) => d < 0)) return null;
  if (polymod([...hrpExpand(hrp), ...data]) !== 1) return null;
  return { hrp, bytes: Uint8Array.from(convertBits(data.slice(0, -6), 5, 8, false)) };
}

/** `npub1…` for a 64-character hex public key. */
export function npubFor(pubkeyHex) {
  return bech32Encode("npub", hexToBytes(pubkeyHex));
}

/** `nsec1…` for a 64-character hex secret key. */
export function nsecFor(secretHex) {
  return bech32Encode("nsec", hexToBytes(secretHex));
}

/**
 * A secret key from whatever the person pasted: an `nsec1…`, or the bare hex.
 *
 * Returns null rather than throwing so a form can say "that is not a key" without a
 * try/catch around every call.
 */
export function secretFromInput(input) {
  const text = String(input || "").trim();
  if (/^[0-9a-f]{64}$/i.test(text)) return text.toLowerCase();
  if (/^nsec1/i.test(text)) {
    const decoded = bech32Decode(text);
    if (decoded?.hrp === "nsec" && decoded.bytes.length === 32) return bytesToHex(decoded.bytes);
  }
  return null;
}

/** Store a key this browser will sign with. Returns its npub. */
export async function importLocalKey(input) {
  const secret = secretFromInput(input);
  if (!secret) throw new Error("that is not an nsec or a 64-character hex secret key");
  localStorage.setItem(KEY_SLOT, secret);
  const { getPublicKey } = await schnorr();
  return npubFor(bytesToHex(getPublicKey(hexToBytes(secret))));
}

/** The key this browser would sign with, as an nsec, so it can be used somewhere else. */
export function exportLocalKey() {
  const secret = localStorage.getItem(KEY_SLOT);
  return secret ? nsecFor(secret) : null;
}

/**
 * Who would sign a write right now, without creating a key as a side effect.
 *
 * `null` means there is nothing to sign with yet: no extension, and nothing imported or
 * generated. A site can be published from this state -- a key is generated on demand --
 * but the person should be told which one it will be before their first publish.
 */
export async function currentIdentity() {
  if (window.nostr?.signEvent && window.nostr.getPublicKey) {
    try {
      const pubkey = await window.nostr.getPublicKey();
      if (pubkey) return { source: "extension", pubkey, npub: npubFor(pubkey) };
    } catch {
      // Extension present but locked; fall through to the key this browser holds.
    }
  }
  const secret = localStorage.getItem(KEY_SLOT);
  if (!secret) return null;
  const { getPublicKey } = await schnorr();
  const pubkey = bytesToHex(getPublicKey(hexToBytes(secret)));
  return { source: "local", pubkey, npub: npubFor(pubkey) };
}

/**
 * The credential for a write that is not about one blob: `publish`, `allow`, and friends.
 *
 * Cloudflare first -- that identity works from any browser and any device -- and the
 * Nostr key when there is no session, which is the only credential a site without an
 * OAuth client has.
 */
export async function writeCredential(action) {
  const ticket = await sessionTicket().catch(() => null);
  if (ticket) return { header: `Ticket ${ticket}`, via: "ticket", identity: "cloudflare" };
  const signer = await getSigner();
  return {
    header: await authoriseAction(signer, action),
    via: "nostr",
    identity: `nostr:${signer.pubkey}`,
    npub: npubFor(signer.pubkey),
  };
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

// A signed event that carries no blob hash: for actions about the site itself rather
// than one blob (`publish` for the pointer, `allow` for the write allow-list).
const authoriseAction = (signer, action) =>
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
    headers: { authorization: await authoriseAction(who, "allow") },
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
