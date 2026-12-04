// gitrepo.js -- a real git repository for the mounted site, in the browser.
//
// isomorphic-git does the object format, trees and commits. Its filesystem is a small
// in-memory POSIX adapter: the workdir is a materialisation, while the canonical bytes
// stay in the content-addressed store, so only files whose bytes changed are written
// before a commit.
//
// Loaded from a CDN because browser-origin has no build step; if the CDN is
// unreachable the caller can publish without a commit rather than fail.

import { store } from "./origin.js";

const GIT_URL = "https://esm.sh/isomorphic-git@1.45.0";

const DIR = "/site";
// The repository itself lives in the content-addressed store under /.git, so a reload
// restores history without a server and the objects travel with everything else.
const GIT_PREFIX = "/.git/";
const BRANCH = "main";
const META_KEY = "wiki3.git";
const DEFAULT_AUTHOR = { name: "wiki3", email: "noreply@wiki3.ai" };

let loaded = null;
async function load() {
  if (!loaded) {
    const gitModule = await import(GIT_URL);
    const git = gitModule.default || gitModule;
    if (typeof git?.init !== "function") throw new Error("could not load isomorphic-git");
    loaded = { git };
  }
  return loaded;
}

// isomorphic-git only needs the promise-based POSIX surface below. LightningFS exists
// for this too, but it does not survive CDN bundling (it reaches for globals the bundle
// does not provide), and the repo is small enough that a map is honest.
const fsError = (code, path) => Object.assign(new Error(`${code}: ${path}`), { code, path, errno: -2 });

class MemoryFS {
  constructor() {
    this.files = new Map();
    this.dirs = new Set(["/"]);
  }

  normalise(path) {
    return "/" + String(path).split("/").filter((part) => part && part !== ".").join("/");
  }

  parentOf(path) {
    const index = path.lastIndexOf("/");
    return index <= 0 ? "/" : path.slice(0, index);
  }

  ensureDir(path) {
    const parts = path.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current += "/" + part;
      this.dirs.add(current);
    }
  }

  entry(path) {
    const normalised = this.normalise(path);
    const common = { mtimeMs: Date.now(), ctimeMs: Date.now(), uid: 1, gid: 1, dev: 1 };
    if (this.dirs.has(normalised)) {
      // isomorphic-git calls these methods on the stats it gets back, so a plain
      // {type} object is not enough.
      return {
        ...common, type: "dir", mode: 0o040755, size: 0, ino: 1,
        isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false,
      };
    }
    const data = this.files.get(normalised);
    if (!data) throw fsError("ENOENT", normalised);
    return {
      ...common, type: "file", mode: 0o100644, size: data.length, ino: 2,
      isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false,
    };
  }

  async readFile(path, options = {}) {
    const normalised = this.normalise(path);
    const data = this.files.get(normalised);
    if (!data) throw fsError("ENOENT", normalised);
    const encoding = typeof options === "string" ? options : options?.encoding;
    if (encoding === "utf8" || encoding === "utf-8") return new TextDecoder().decode(data);
    return data;
  }

  async writeFile(path, data) {
    const normalised = this.normalise(path);
    this.ensureDir(this.parentOf(normalised));
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
    this.files.set(normalised, bytes);
  }

  async unlink(path) {
    const normalised = this.normalise(path);
    if (!this.files.delete(normalised)) throw fsError("ENOENT", normalised);
  }

  async readdir(path) {
    const normalised = this.normalise(path);
    if (!this.dirs.has(normalised)) throw fsError("ENOENT", normalised);
    const prefix = normalised === "/" ? "/" : normalised + "/";
    const names = new Set();
    for (const full of [...this.files.keys(), ...this.dirs]) {
      if (full === normalised || !full.startsWith(prefix)) continue;
      names.add(full.slice(prefix.length).split("/")[0]);
    }
    return [...names].sort();
  }

  async mkdir(path) {
    const normalised = this.normalise(path);
    if (this.dirs.has(normalised) || this.files.has(normalised)) throw fsError("EEXIST", normalised);
    this.ensureDir(normalised);
  }

  async rmdir(path) {
    const normalised = this.normalise(path);
    const prefix = normalised === "/" ? "/" : normalised + "/";
    for (const full of [...this.files.keys(), ...this.dirs]) {
      if (full !== normalised && full.startsWith(prefix)) throw fsError("ENOTEMPTY", normalised);
    }
    this.dirs.delete(normalised);
  }

  async stat(path) {
    return this.entry(path);
  }

  async lstat(path) {
    return this.entry(path);
  }

  async readlink(path) {
    throw fsError("EINVAL", this.normalise(path));
  }

  async symlink(target, path) {
    throw fsError("EPERM", this.normalise(path));
  }

  async chmod() {}

  async rename(from, to) {
    const source = this.normalise(from);
    const target = this.normalise(to);
    const data = this.files.get(source);
    if (!data) throw fsError("ENOENT", source);
    this.files.delete(source);
    this.ensureDir(this.parentOf(target));
    this.files.set(target, data);
  }
}

/** Files in the repo that should not travel to a published site. */
export const isPublishable = (path) =>
  !/(^|\/)\.git(\/|$)/.test(path) && !/(^|\/)\.DS_Store$/.test(path);

export function lastCommit() {
  try {
    return JSON.parse(localStorage.getItem(META_KEY) || "null");
  } catch {
    return null;
  }
}

const sameBytes = (a, b) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

async function mkdirp(fs, path) {
  const parts = path.split("/").filter(Boolean);
  let current = "";
  for (const part of parts) {
    current += "/" + part;
    await fs.mkdir(current).catch(() => {});
  }
}

// Every file path under the repo dir, relative to it, ignoring .git.
async function walk(fs, path = DIR, prefix = "", { includeGit = false } = {}) {
  const entries = await fs.readdir(path).catch(() => []);
  const found = [];
  for (const entry of entries) {
    if (entry === ".git" && !includeGit) continue;
    const full = `${path}/${entry}`;
    const stat = await fs.stat(full).catch(() => null);
    if (!stat) continue;
    if (stat.isDirectory()) found.push(...(await walk(fs, full, `${prefix}${entry}/`, { includeGit })));
    else found.push(`${prefix}${entry}`);
  }
  return found;
}

// Reload the saved repository into the fresh filesystem.
async function hydrate(fs) {
  const saved = store.list().filter((entry) => entry.path.startsWith(GIT_PREFIX));
  for (const entry of saved) {
    const file = await store.bytes(entry.path);
    if (file) await fs.writeFile(`${DIR}/${entry.path.slice(1)}`, file.bytes);
  }
  return saved.length;
}

// Put the repository back into the store, so the next session starts where this one
// ended. Objects are named by git's own hash, so re-storing them is idempotent.
async function persist(fs) {
  const files = await walk(fs, `${DIR}/.git`, "", { includeGit: true });
  for (const relative of files) {
    const bytes = await fs.readFile(`${DIR}/.git/${relative}`).catch(() => null);
    if (bytes) await store.set(`${GIT_PREFIX}${relative}`, new Uint8Array(bytes), "application/octet-stream");
  }
  await store.settled();
  return files.length;
}

// One filesystem per page session: git needs its index and objects to survive between
// calls, and hydrating from the store is what makes that work after a reload.
let repoPromise = null;
function repo() {
  if (!repoPromise) {
    repoPromise = (async () => {
      const { git } = await load();
      const fs = new MemoryFS();
      const restored = await hydrate(fs);
      return { git, fs, restored };
    })();
  }
  return repoPromise;
}

/**
 * Commit the given files (from the content-addressed store) as one commit.
 * Returns the commit oid, what changed, and the recent log.
 */
export async function commitSite({ files, message, author = DEFAULT_AUTHOR } = {}) {
  if (!files?.length) throw new Error("nothing to commit");
  const { git, fs, restored } = await repo();

  await mkdirp(fs, DIR);
  const wanted = new Set();

  for (const file of files) {
    const relative = String(file.path).replace(/^\/+/, "");
    if (!relative || !isPublishable(relative)) continue;
    wanted.add(relative);

    const abs = `${DIR}/${relative}`;
    await mkdirp(fs, abs.slice(0, abs.lastIndexOf("/")));
    const current = await fs.readFile(abs, { encoding: "binary" }).catch(() => null);
    const bytes = current ? new Uint8Array(current) : null;
    // Rewriting an unchanged file would still produce the same blob, but skipping the
    // write is what keeps a big site cheap to re-publish.
    if (!bytes || !sameBytes(bytes, file.data)) {
      await fs.writeFile(abs, file.data);
    }
  }

  // Files that left the site must leave the workdir too, or the commit would keep them.
  for (const relative of await walk(fs)) {
    if (wanted.has(relative)) continue;
    await fs.unlink(`${DIR}/${relative}`).catch(() => {});
  }

  await git.init({ fs, dir: DIR, defaultBranch: BRANCH }).catch(() => {});

  // statusMatrix reports head/workdir/stage per path; acting only on differences is
  // what makes the second publish of an unchanged site a no-op commit.
  const matrix = await git.statusMatrix({ fs, dir: DIR });
  const changed = [];
  for (const [path, head, workdir] of matrix) {
    if (workdir === 0) {
      await git.remove({ fs, dir: DIR, filepath: path });
      changed.push(`-${path}`);
    } else if (head !== workdir) {
      await git.add({ fs, dir: DIR, filepath: path });
      changed.push(`${head === 0 ? "+" : "~"}${path}`);
    }
  }

  const oid = await git.commit({
    fs,
    dir: DIR,
    message: message || `Publish ${new Date().toISOString()}`,
    author,
  });

  const saved = await persist(fs);
  const log = await git.log({ fs, dir: DIR, depth: 5 }).catch(() => []);
  const meta = {
    oid,
    branch: BRANCH,
    message: log[0]?.commit?.message?.trim() || message,
    at: new Date().toISOString(),
    commits: log.length,
    changed,
    restored,
    saved,
  };
  localStorage.setItem(META_KEY, JSON.stringify(meta));
  return meta;
}

/** Recent commits, newest first. Empty when the repo cannot be loaded. */
export async function history(depth = 10) {
  const { git, fs } = await repo();
  return git.log({ fs, dir: DIR, depth }).catch(() => []);
}

// ---- moving the repository to and from the blob store ----------------------
// The site's git objects are ordinary blobs under /.git, so they ride the same transport
// as the site itself. `pack.json` is the only index a second browser needs: it names each
// object's blob hash, and a pull fetches just the ones whose hash is absent locally.

const PACK_PATH = "/.git/pack.json";

/** Describe the repository as blobs. Cheap: reads the store index, not the objects. */
export async function packRepo() {
  await store.settled();
  const objects = store.list()
    .filter((entry) => entry.path.startsWith("/.git/") && entry.path !== PACK_PATH && entry.hash)
    .map((entry) => ({ path: entry.path, sha256: entry.hash, size: entry.size }));
  const meta = lastCommit();
  return {
    version: 1,
    branch: BRANCH,
    head: meta?.oid ?? null,
    generatedAt: new Date().toISOString(),
    objects,
  };
}

/**
 * Write the pack index into the store, ready for the publish upload (which sends every
 * blob the server is missing, this one included). Returns the pack's own hash so it can
 * be recorded in the site manifest.
 */
export async function syncRepo() {
  const pack = await packRepo();
  const job = store.set(PACK_PATH, new TextEncoder().encode(JSON.stringify(pack)), "application/json");
  const hash = await job;
  await store.settled();
  return { pack, hash };
}

/**
 * Fetch a repository described by a pack hash, storing only the objects this browser
 * does not already have. `blobs` is a base URL that serves `/blossom/<sha256>`.
 */
export async function pullRepo({ packSha, blobs, target = store } = {}) {
  if (!/^[0-9a-f]{64}$/.test(packSha || "")) throw new Error("pullRepo needs the pack's sha256");
  if (!blobs) throw new Error("pullRepo needs a blob server URL");

  const base = String(blobs).replace(/\/+$/, "");
  const readBlob = async (sha) => {
    const response = await fetch(`${base}/${sha}`);
    if (!response.ok) throw new Error(`blob ${sha.slice(0, 8)} answered ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };

  const pack = JSON.parse(new TextDecoder().decode(await readBlob(packSha)));
  const local = new Map(target.list().map((entry) => [entry.path, entry.hash]));

  const missing = pack.objects.filter((object) => local.get(object.path) !== object.sha256);
  for (const object of missing) {
    await target.set(object.path, await readBlob(object.sha256), "application/octet-stream");
  }
  await target.settled();

  return {
    head: pack.head,
    total: pack.objects.length,
    fetched: missing.length,
    skipped: pack.objects.length - missing.length,
  };
}
