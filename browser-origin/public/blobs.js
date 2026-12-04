// blobs.js -- where the tab keeps the site while it is served and published.
//
// Storage is content addressed: a blob's name is the SHA-256 of its own bytes, which
// is exactly the identity Blossom uses for `GET /<sha256>` (BUD-01) and `PUT /upload`
// (BUD-02). So a file stored here can be handed to any Blossom server and read back
// unchanged, and identical bytes are only ever written once no matter how many paths
// point at them.
//
// The mutable half -- path -> hash plus MIME type -- is not something Blossom defines,
// so it lives in `index.json` next to the blobs.
//
// Backend is OPFS when the browser has it, so a site survives a reload without a
// server, and an in-memory map otherwise (Node tests, private-mode Safari).

const HEX64 = /^[0-9a-f]{64}$/;
const INDEX_FILE = "index.json";

export function extensionOf(path) {
  const match = path.match(/\.([^./]+)$/);
  return match ? match[1].toLowerCase() : "bin";
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// BUD-10: blossom:<sha256>.<ext>[?xs=…&as=…&sz=…]
export function blossomURI({ hash, ext, size, servers = [], authors = [] }) {
  if (!HEX64.test(hash)) throw new Error("blossom URIs need a 64-character lowercase sha256");
  const params = new URLSearchParams();
  for (const server of servers) params.append("xs", server);
  for (const author of authors) params.append("as", author);
  if (size) params.set("sz", String(size));
  const query = params.toString();
  return `blossom:${hash}.${ext || "bin"}${query ? "?" + query : ""}`;
}

export function parseBlossomURI(uri) {
  const match = /^blossom:([0-9a-f]{64})\.([^?#]+)(?:\?(.*))?$/.exec(uri);
  if (!match) return null;
  const params = new URLSearchParams(match[3] || "");
  return {
    hash: match[1],
    ext: match[2],
    servers: params.getAll("xs"),
    authors: params.getAll("as"),
    size: params.get("sz") ? Number(params.get("sz")) : undefined,
  };
}

// ---- backends --------------------------------------------------------------
// The only thing a backend has to do: store bytes under a hash, read them back, and
// keep one small text file. Nothing here knows about paths or MIME types.

function memoryBackend() {
  const blobs = new Map();
  let manifest = null;
  return {
    kind: "memory",
    async readBlob(hash) { const found = blobs.get(hash); return found ? found.slice() : null; },
    async writeBlob(hash, bytes) { if (!blobs.has(hash)) blobs.set(hash, bytes.slice()); },
    async hasBlob(hash) { return blobs.has(hash); },
    async readIndex() { return manifest; },
    async writeIndex(text) { manifest = text; },
  };
}

async function opfsBackend(dirName) {
  if (typeof navigator === "undefined" || !navigator.storage?.getDirectory) return null;
  let dir;
  try {
    dir = await (await navigator.storage.getDirectory())
      .getDirectoryHandle(dirName, { create: true });
  } catch {
    return null;
  }
  const read = async (name) => {
    try {
      const file = await (await dir.getFileHandle(name)).getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch {
      return null;
    }
  };
  const write = async (name, data) => {
    const handle = await dir.getFileHandle(name, { create: true });
    const stream = await handle.createWritable();
    await stream.write(data);
    await stream.close();
  };
  return {
    kind: "opfs",
    readBlob: (hash) => read(hash),
    writeBlob: (hash, bytes) => write(hash, bytes),
    hasBlob: async (hash) => {
      try { await dir.getFileHandle(hash); return true; } catch { return false; }
    },
    readIndex: async () => {
      const raw = await read(INDEX_FILE);
      return raw ? new TextDecoder().decode(raw) : null;
    },
    writeIndex: (text) => write(INDEX_FILE, new TextEncoder().encode(text)),
  };
}

// ---- the store -------------------------------------------------------------

export function createStore(backend) {
  // path -> { hash, size, type, demo } (+ `bytes` while a write is still hashing)
  const index = new Map();
  const blobs = new Map(); // hash -> bytes, so a hot path never touches storage twice
  const pending = new Set();
  let writeChain = Promise.resolve();
  let writeQueued = false;

  function serialize() {
    const entries = {};
    for (const [path, entry] of index) {
      if (!entry.hash) continue; // still hashing; the next write will include it
      entries[path] = { hash: entry.hash, size: entry.size, type: entry.type, demo: !!entry.demo };
    }
    return JSON.stringify({ version: 1, entries }, null, 0);
  }

  function scheduleWrite() {
    if (writeQueued) return;
    writeQueued = true;
    writeChain = writeChain
      .then(async () => { writeQueued = false; await backend.writeIndex(serialize()); })
      .catch(() => { writeQueued = false; });
  }

  function track(job) {
    pending.add(job);
    job.then(() => pending.delete(job), () => pending.delete(job));
    return job;
  }

  // Store bytes at a path. Resolves to the blob's hash once the bytes are durable.
  // The entry is usable (and servable) immediately, before hashing finishes.
  function set(path, bytes, type, { demo = false } = {}) {
    const existing = index.get(path);
    // The built-in demo site is a placeholder, so it must never overwrite a real file
    // that was restored from OPFS by an earlier session.
    if (demo && existing && !existing.demo) return Promise.resolve(existing.hash);
    index.set(path, { hash: null, size: bytes.length, type, demo, bytes });
    return track((async () => {
      const hash = await sha256Hex(bytes);
      if (!(await backend.hasBlob(hash))) await backend.writeBlob(hash, bytes);
      blobs.set(hash, bytes);
      index.set(path, { hash, size: bytes.length, type, demo });
      scheduleWrite();
      return hash;
    })());
  }

  function list() {
    return [...index.entries()].map(([path, entry]) => ({
      path, hash: entry.hash, size: entry.size, type: entry.type, demo: !!entry.demo,
    }));
  }

  function paths({ includeDemo = false } = {}) {
    return [...index.entries()]
      .filter(([, entry]) => includeDemo || !entry.demo)
      .map(([path]) => path)
      .sort((a, b) => a.localeCompare(b));
  }

  async function bytes(path) {
    const entry = index.get(path);
    if (!entry) return null;
    let data = entry.bytes;
    if (!data && entry.hash) {
      data = blobs.get(entry.hash) || (await backend.readBlob(entry.hash)) || undefined;
      if (!data) return null;
      blobs.set(entry.hash, data);
    }
    if (!data) return null;
    return { path, bytes: data, type: entry.type, hash: entry.hash, demo: !!entry.demo };
  }

  async function settled() {
    await Promise.all([...pending]);
    await writeChain;
  }

  async function snapshot({ includeDemo = false } = {}) {
    await settled();
    const out = [];
    for (const path of paths({ includeDemo })) {
      const file = await bytes(path);
      if (file) out.push({ path, type: file.type, data: file.bytes, hash: file.hash });
    }
    return out;
  }

  // Deduplication is the point of content addressing: `files` counts paths, `blobs`
  // counts distinct hashes, and the difference is what a path-per-file store would
  // have written twice.
  async function stats() {
    await settled();
    let files = 0, size = 0;
    const unique = new Map();
    for (const entry of index.values()) {
      if (entry.demo) continue;
      files++;
      size += entry.size;
      if (entry.hash) unique.set(entry.hash, entry.size);
    }
    let uniqueBytes = 0;
    for (const n of unique.values()) uniqueBytes += n;
    return { files, blobs: unique.size, bytes: size, uniqueBytes, savedBytes: size - uniqueBytes };
  }

  function uriFor(path, hints = {}) {
    const entry = index.get(path);
    if (!entry?.hash) return null;
    return blossomURI({ hash: entry.hash, ext: extensionOf(path), size: entry.size, ...hints });
  }

  // Distinct hashes referenced by the site, which is what a Blossom upload needs:
  // one request per unique blob, not per path.
  async function uniqueHashes() {
    await settled();
    const out = new Map();
    for (const entry of index.values()) {
      if (entry.demo || !entry.hash) continue;
      if (!out.has(entry.hash)) out.set(entry.hash, { size: entry.size, type: entry.type });
    }
    return out;
  }

  // Bytes by hash, for callers that already know the address (upload, re-publish).
  async function read(hash) {
    if (!HEX64.test(hash || "")) return null;
    const cached = blobs.get(hash) || (await backend.readBlob(hash));
    if (!cached) return null;
    blobs.set(hash, cached);
    return cached;
  }

  // Reload the index written by a previous session. Blobs are read on demand, so
  // opening a big site costs one small JSON parse.
  async function hydrate() {
    const text = await backend.readIndex();
    if (!text) return { backend: backend.kind, entries: 0 };
    let parsed;
    try { parsed = JSON.parse(text); } catch { return { backend: backend.kind, entries: 0 }; }
    for (const [path, entry] of Object.entries(parsed?.entries || {})) {
      if (!HEX64.test(entry?.hash || "")) continue;
      index.set(path, {
        hash: entry.hash, size: entry.size | 0, type: entry.type || "application/octet-stream",
        demo: !!entry.demo,
      });
    }
    return { backend: backend.kind, entries: index.size };
  }

  return {
    backend: backend.kind, set, list, paths, bytes, snapshot, stats, uriFor, settled, hydrate,
    uniqueHashes, read,
  };
}

export async function openStore({ dir = "wiki3-site" } = {}) {
  const backend = (await opfsBackend(dir)) || memoryBackend();
  const store = createStore(backend);
  await store.hydrate();
  return store;
}

/**
 * A store that lives only for this page session.
 *
 * Publishing a single rendered page wants content addressing (hash servers as the
 * identity, dedupe is free) but not persistence: the page is re-rendered on every
 * publish, and writing it into the shared OPFS store would overwrite the mounted site's
 * `/index.html` with whichever notebook was published last.
 */
export function memoryStore() {
  return createStore(memoryBackend());
}
