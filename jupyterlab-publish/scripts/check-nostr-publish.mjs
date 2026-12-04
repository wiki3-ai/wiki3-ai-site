/**
 * Does the Worker accept a Nostr-signed publish at all?
 *
 * The site's publisher list is `cf:<our account>`, so a key *should* be refused -- and the
 * refusal is the proof: 403 comes from `mayPublish`, which is only reached after the event's
 * signature, kind, expiration and action tag have all been checked. A 400 or 401 would mean
 * the wiring is wrong.
 */
import { schnorr } from '@noble/curves/secp256k1.js';

const host = process.argv[2] || 'https://wiki3-site-home.jim-2ad.workers.dev';

const hex = (bytes) => [...Uint8Array.from(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const base64url = (text) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const secret = schnorr.utils.randomSecretKey();
const pubkey = hex(schnorr.getPublicKey(secret));

const template = {
  kind: 24242,
  created_at: Math.floor(Date.now() / 1000),
  tags: [
    ['t', 'publish'],
    ['expiration', String(Math.floor(Date.now() / 1000) + 300)],
  ],
  content: 'Publish',
  pubkey,
};
const digest = await crypto.subtle.digest(
    'SHA-256',
  new TextEncoder().encode(
    JSON.stringify([0, template.pubkey, template.created_at, template.kind, template.tags, template.content]),
  ),
);
const idBytes = new Uint8Array(digest);
const event = { ...template, id: hex(idBytes), sig: hex(await schnorr.sign(idBytes, secret)) };
const header = `Nostr ${base64url(JSON.stringify(event))}`;

const cid = 'a'.repeat(64);
const response = await fetch(`${host}/site/current?site=draft`, {
  method: 'PUT',
  headers: { authorization: header, 'content-type': 'application/json' },
  body: JSON.stringify({ cid }),
});
const body = await response.text();

console.log('pubkey  nostr:' + pubkey);
console.log('status ', response.status);
console.log('body   ', body.slice(0, 200));
console.log(
  response.status === 403
    ? 'PASS  the event was verified, and the identity is simply not a publisher here'
    : 'FAIL  expected 403 from the publisher check',
);
process.exit(response.status === 403 ? 0 : 1);
