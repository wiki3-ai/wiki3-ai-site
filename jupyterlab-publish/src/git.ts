/**
 * A real git repository for the files in this notebook drive, in the browser.
 *
 * isomorphic-git does the object format, trees and commits. Its filesystem is a small
 * in-memory POSIX adapter: the working tree is materialised from the JupyterLite
 * contents API one file at a time, while the repository itself lives in OPFS so a
 * commit survives a reload and is invisible to the file browser.
 *
 * Nothing here is GitHub. The point is a local history of the files you edit -- commit,
 * see what changed, get a file back -- and the objects travel as blobs when the site is
 * published.
 */

const GIT_URL = 'https://esm.sh/isomorphic-git@1.45.0';
const OPFS_DIR = 'wiki3-git';
const DIR = '/repo';
const BRANCH = 'main';

export const DEFAULT_AUTHOR = { name: 'wiki3', email: 'noreply@wiki3.ai' };

export interface CommitInfo {
  oid: string;
  short: string;
  message: string;
  at: string;
  /** True when this commit is the one that changed the file asked about. */
  touched?: boolean;
}

export interface CommitResult extends CommitInfo {
  changed: string[];
  /** Files that were already identical, so the commit was a no-op for them. */
  unchanged: number;
}

// ---- filesystem ------------------------------------------------------------
// isomorphic-git only needs the promise-based POSIX surface below. LightningFS exists
// for this too, but it does not survive CDN bundling, and a browser drive is small
// enough that a map is honest.

const fsError = (code: string, path: string) =>
  Object.assign(new Error(`${code}: ${path}`), { code, path, errno: -2 });

class MemoryFS {
  files = new Map<string, Uint8Array>();
  dirs = new Set<string>(['/']);

  normalise(path: string): string {
    return '/' + String(path).split('/').filter((part) => part && part !== '.').join('/');
  }

  parentOf(path: string): string {
    const index = path.lastIndexOf('/');
    return index <= 0 ? '/' : path.slice(0, index);
  }

  ensureDir(path: string): void {
    let current = '';
    for (const part of path.split('/').filter(Boolean)) {
      current += '/' + part;
      this.dirs.add(current);
    }
  }

  entry(path: string) {
    const normalised = this.normalise(path);
    const common = { mtimeMs: Date.now(), ctimeMs: Date.now(), uid: 1, gid: 1, dev: 1 };
    if (this.dirs.has(normalised)) {
      // isomorphic-git calls these methods on whatever stat() returns.
      return {
        ...common, type: 'dir', mode: 0o040755, size: 0, ino: 1,
        isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false,
      };
    }
    const data = this.files.get(normalised);
    if (!data) throw fsError('ENOENT', normalised);
    return {
      ...common, type: 'file', mode: 0o100644, size: data.length, ino: 2,
      isDirectory: () => false, isFile: () => true, isSymbolicLink: () => false,
    };
  }

  async readFile(path: string, options: any = {}): Promise<any> {
    const normalised = this.normalise(path);
    const data = this.files.get(normalised);
    if (!data) throw fsError('ENOENT', normalised);
    const encoding = typeof options === 'string' ? options : options?.encoding;
    if (encoding === 'utf8' || encoding === 'utf-8') return new TextDecoder().decode(data);
    return data;
  }

  async writeFile(path: string, data: any): Promise<void> {
    const normalised = this.normalise(path);
    this.ensureDir(this.parentOf(normalised));
    this.files.set(normalised, typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data));
  }

  async unlink(path: string): Promise<void> {
    const normalised = this.normalise(path);
    if (!this.files.delete(normalised)) throw fsError('ENOENT', normalised);
  }

  async readdir(path: string): Promise<string[]> {
    const normalised = this.normalise(path);
    if (!this.dirs.has(normalised)) throw fsError('ENOENT', normalised);
    const prefix = normalised === '/' ? '/' : normalised + '/';
    const names = new Set<string>();
    for (const full of [...this.files.keys(), ...this.dirs]) {
      if (full === normalised || !full.startsWith(prefix)) continue;
      names.add(full.slice(prefix.length).split('/')[0]);
    }
    return [...names].sort();
  }

  async mkdir(path: string): Promise<void> {
    const normalised = this.normalise(path);
    if (this.dirs.has(normalised) || this.files.has(normalised)) throw fsError('EEXIST', normalised);
    this.ensureDir(normalised);
  }

  async rmdir(path: string): Promise<void> {
    const normalised = this.normalise(path);
    const prefix = normalised === '/' ? '/' : normalised + '/';
    for (const full of [...this.files.keys(), ...this.dirs]) {
      if (full !== normalised && full.startsWith(prefix)) throw fsError('ENOTEMPTY', normalised);
    }
    this.dirs.delete(normalised);
  }

  async stat(path: string) { return this.entry(path); }
  async lstat(path: string) { return this.entry(path); }
  async readlink(path: string): Promise<void> { throw fsError('EINVAL', this.normalise(path)); }
  async symlink(_target: string, path: string): Promise<void> { throw fsError('EPERM', this.normalise(path)); }
  async chmod(): Promise<void> { /* mode bits are not interesting here */ }

  async rename(from: string, to: string): Promise<void> {
    const source = this.normalise(from);
    const target = this.normalise(to);
    const data = this.files.get(source);
    if (!data) throw fsError('ENOENT', source);
    this.files.delete(source);
    this.ensureDir(this.parentOf(target));
    this.files.set(target, data);
  }
}

const walk = async (fs: MemoryFS, path: string, prefix = ''): Promise<string[]> => {
  const entries = await fs.readdir(path).catch(() => [] as string[]);
  const found: string[] = [];
  for (const entry of entries) {
    const full = `${path}/${entry}`;
    const stat = await fs.stat(full).catch(() => null);
    if (!stat) continue;
    if (stat.isDirectory()) found.push(...(await walk(fs, full, `${prefix}${entry}/`)));
    else found.push(`${prefix}${entry}`);
  }
  return found;
};

// ---- persistence -----------------------------------------------------------
// OPFS is not visible to the file browser and needs no contents-API dance, so the
// repository lives there. Names are flattened (`objects/ab/cd` -> `objects__ab__cd`)
// because only this module ever needs to read them back.

let rootPromise: Promise<FileSystemDirectoryHandle | null> | null = null;

function opfsRoot(): Promise<FileSystemDirectoryHandle | null> {
  if (!rootPromise) {
    rootPromise = (async () => {
      try {
        if (!navigator.storage?.getDirectory) return null;
        const root = await navigator.storage.getDirectory();
        return await root.getDirectoryHandle(OPFS_DIR, { create: true });
      } catch {
        return null;
      }
    })();
  }
  return rootPromise;
}

const flatten = (path: string) => path.replace(/^\/+/, '').replace(/\//g, '__');
const unflatten = (name: string) => name.replace(/__/g, '/');

async function persist(fs: MemoryFS): Promise<number> {
  const dir = await opfsRoot();
  if (!dir) return 0;
  const paths = await walk(fs, `${DIR}/.git`);
  for (const relative of paths) {
    const bytes = await fs.readFile(`${DIR}/.git/${relative}`).catch(() => null);
    if (!bytes) continue;
    const handle = await dir.getFileHandle(flatten(relative), { create: true });
    const stream = await handle.createWritable();
    await stream.write(bytes);
    await stream.close();
  }
  return paths.length;
}

async function hydrate(fs: MemoryFS): Promise<number> {
  const dir = await opfsRoot();
  if (!dir) return 0;
  let restored = 0;
  // Directory handles are async-iterable in every browser that has OPFS, but the DOM
  // lib in this project predates that, so the loop is typed out by hand.
  for await (const [name, handle] of (dir as any).entries()) {
    if (handle.kind !== 'file') continue;
    const file = await (handle as FileSystemFileHandle).getFile();
    await fs.writeFile(`${DIR}/.git/${unflatten(name)}`, new Uint8Array(await file.arrayBuffer()));
    restored++;
  }
  return restored;
}

// ---- the repository --------------------------------------------------------

interface Repo {
  git: any;
  fs: MemoryFS;
  restored: number;
}

let repoPromise: Promise<Repo> | null = null;

async function loadGit(): Promise<any> {
  const module = await import(/* @vite-ignore */ GIT_URL);
  const git = module.default || module;
  if (typeof git?.init !== 'function') throw new Error('could not load isomorphic-git');
  return git;
}

export function getRepo(): Promise<Repo> {
  if (!repoPromise) {
    repoPromise = (async () => {
      const git = await loadGit();
      const fs = new MemoryFS();
      // Hydration can fail (no OPFS, private mode); an empty repo still works, it just
      // forgets between reloads.
      const restored = await hydrate(fs).catch(() => 0);
      return { git, fs, restored };
    })().catch((error) => {
      repoPromise = null;
      throw error;
    });
  }
  return repoPromise;
}

const mkdirp = async (fs: MemoryFS, path: string) => {
  let current = '';
  for (const part of path.split('/').filter(Boolean)) {
    current += '/' + part;
    await fs.mkdir(current).catch(() => undefined);
  }
};

/** The bytes of one file, as the contents API would hand them over. */
export interface WorkingFile {
  path: string;
  text: string;
}

/**
 * Commit one file. Everything else in the repository stays as it was, so a commit is
 * "this notebook, right now" and the history of a file is the history of that file.
 */
export async function commitFile(
  file: WorkingFile,
  { message, author = DEFAULT_AUTHOR }: { message?: string; author?: typeof DEFAULT_AUTHOR } = {},
): Promise<CommitResult> {
  const { git, fs } = await getRepo();
  await mkdirp(fs, DIR);

  const abs = `${DIR}/${file.path}`;
  await mkdirp(fs, abs.slice(0, abs.lastIndexOf('/')));
  const current = await fs.readFile(abs, { encoding: 'utf8' }).catch(() => null);
  const unchanged = typeof current === 'string' && current === file.text;
  if (!unchanged) await fs.writeFile(abs, new TextEncoder().encode(file.text));

  await git.init({ fs, dir: DIR, defaultBranch: BRANCH }).catch(() => undefined);

  const matrix = await git.statusMatrix({ fs, dir: DIR });
  const changed: string[] = [];
  for (const [path, head, workdir] of matrix) {
    if (path !== file.path) continue;
    if (workdir === 0) await git.remove({ fs, dir: DIR, filepath: path });
    else if (head !== workdir) await git.add({ fs, dir: DIR, filepath: path });
    changed.push(`${head === 0 ? '+' : '~'}${path}`);
  }

  const oid = await git.commit({
    fs,
    dir: DIR,
    message: message?.trim() || `Update ${file.path}`,
    author,
  });
  await persist(fs);

  return {
    oid,
    short: oid.slice(0, 7),
    message: message?.trim() || `Update ${file.path}`,
    at: new Date().toISOString(),
    changed,
    unchanged: unchanged ? 1 : 0,
  };
}

/** Commits, newest first, with the ones that touched `path` marked. */
export async function history(path?: string, depth = 20): Promise<CommitInfo[]> {
  const { git, fs } = await getRepo();
  const log = await git.log({ fs, dir: DIR, depth }).catch(() => []);
  const commits: CommitInfo[] = [];
  for (const entry of log) {
    const message = String(entry.commit.message || '').trim();
    commits.push({
      oid: entry.oid,
      short: entry.oid.slice(0, 7),
      message: message.split('\n')[0],
      at: new Date(Number(entry.commit.author.timestamp) * 1000).toISOString(),
    });
  }
  if (!path) return commits;

  // Which commits changed this file: readBlob does not expose the blob's oid, so the
  // committed text of each commit is compared with the previous one's. Cheaper than it
  // sounds -- the depth is a screenful of commits.
  let previous: string | null = null;
  for (const commit of commits) {
    const blob = await git.readBlob({ fs, dir: DIR, oid: commit.oid, filepath: path }).catch(() => null);
    const text = blob ? new TextDecoder().decode(blob.blob) : null;
    commit.touched = text !== previous;
    previous = text;
  }
  return commits;
}

/**
 * The committed text of one file, so it can be put back into the drive.
 * Returns null when the file is not in the repository at all.
 */
export async function committedText(path: string): Promise<string | null> {
  const { git, fs } = await getRepo();
  const blob = await git.readBlob({ fs, dir: DIR, oid: 'HEAD', filepath: path }).catch(() => null);
  if (!blob) return null;
  return new TextDecoder().decode(blob.blob);
}

/** How many objects the repository holds, for the "is anything committed" case. */
export async function repoStats(): Promise<{ commits: number; objects: number; restored: number }> {
  const { git, fs, restored } = await getRepo();
  const log = await git.log({ fs, dir: DIR, depth: 1000 }).catch(() => []);
  const objects = (await walk(fs, `${DIR}/.git/objects`).catch(() => [] as string[])).length;
  return { commits: log.length, objects, restored };
}
