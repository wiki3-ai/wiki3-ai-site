// Does a rejected Cloudflare session lead to consent, or to a dead end?
//
// The bug: a token in sessionStorage was trusted. Once Cloudflare stopped accepting it,
// publishing failed with "sign-in did not produce a ticket" and never offered to sign in.
//
//   node test/auth-recovery.mjs
//
// It loads the bundle the site actually ships (docs/wiki3/engine.js), so it fails if the
// bundle is stale.

const store = new Map([['wiki3.publish.token', 'a-stale-token']]);

globalThis.sessionStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => store.set(key, value),
  removeItem: (key) => store.delete(key),
};
globalThis.location = { origin: 'https://example.test', search: '', href: 'https://example.test/lab/' };

let ticketCalls = 0;
let ticketStatus = 401;
globalThis.fetch = async (url) => {
  const href = String(url);
  if (href.endsWith('/blossom/ticket')) {
    ticketCalls += 1;
    return new Response('{}', { status: ticketStatus });
  }
  return new Response('{}', { status: 200 });
};

let opened = null;
globalThis.window = {
  open: (url) => {
    opened = url;
    const popup = { closed: false };
    // Cloudflare's window would stay open; closing it is how the flow ends without consent.
    setTimeout(() => {
      popup.closed = true;
    }, 700);
    return popup;
  },
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

const engine = await import(new URL('../../docs/wiki3/engine.js', import.meta.url).href);

const clientId = '0123456789abcdef0123456789abcdef';
let message = null;
try {
  await engine.ensureSession({ clientId, scopes: 'workers-scripts.write', onStatus: () => undefined });
} catch (error) {
  message = error.message;
}

console.log('ticket request(s):', ticketCalls);
console.log('consent popup opened:', Boolean(opened));
console.log('popup is the auth URL:', String(opened || '').startsWith('https://dash.cloudflare.com/oauth2/auth'));
console.log('token cleared:', !store.has('wiki3.publish.token'));
console.log('message:', message);

const good =
  ticketCalls === 1 &&
  opened &&
  String(opened).startsWith('https://dash.cloudflare.com/oauth2/auth') &&
  !store.has('wiki3.publish.token') &&
  /sign-in window closed/i.test(String(message));

console.log(good ? '\nPASS  a refused session leads to consent' : '\nFAIL  the flow did not recover');

// A token that is still good must not pop a window.
store.set('wiki3.publish.token', 'a-fresh-token');
ticketStatus = 200;
ticketCalls = 0;
opened = null;
globalThis.fetch = async (url) => {
  const href = String(url);
  if (href.endsWith('/blossom/ticket')) {
    ticketCalls += 1;
    return new Response(JSON.stringify({ ticket: 'ok', expires: Math.floor(Date.now() / 1000) + 600 }), { status: 200 });
  }
  return new Response('{}', { status: 200 });
};
const session = await engine.ensureSession({ clientId, scopes: 'workers-scripts.write' });
console.log('reused token:', session === 'a-fresh-token', '| popups:', Boolean(opened), '| ticket requests:', ticketCalls);
