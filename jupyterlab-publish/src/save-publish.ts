/**
 * A notebook you save is a page in this browser, and that is all it is.
 *
 * Rendering and storing happen here: the site's own store (OPFS) holds the pages, so a
 * save is a write, not a request. Nothing in this file talks to Cloudflare -- which is
 * why saving a cell never asks anyone to sign in, and why the editor keeps working with
 * no network at all.
 *
 * Syncing is a separate, deliberate act (`site-publish.ts`). It reads what is already in
 * the store and uploads it. That is the whole relationship: the browser is the site, and
 * the account gets a copy when its owner says so.
 */

import { ContentsLike, RenderedSite, renderSite } from './site-render';
import { rendererIdentitySource } from './renderer';
import {
  SiteStore,
  loadRecords,
  rendererIdentity,
  saveRecords,
  storeReader,
} from './site-cache';

export type { SiteStore };

export interface TreeEntry {
  sha256: string;
  size: number;
  type: string;
}

export type SiteTree = Record<string, TreeEntry>;

// ---- the store -------------------------------------------------------------
// One store per origin, so "what the site is" survives a reload and a tab: the pages an
// author saved yesterday are the pages a sync uploads today.

let storePromise: Promise<SiteStore> | null = null;
let enginePromise: Promise<any> | null = null;

/** The publish engine, loaded once. */
export function loadEngine(): Promise<any> {
  if (!enginePromise) {
    enginePromise = import(`${location.origin}/wiki3/engine.js?v=7`).catch((error: unknown) => {
      enginePromise = null;
      throw error;
    });
  }
  return enginePromise;
}

export function siteStore(): Promise<SiteStore> {
  if (!storePromise) {
    storePromise = (async () => {
      const engine: any = await loadEngine();
      const store = await engine.openStore({ dir: 'wiki3-site' });
      console.log(`[wiki3 site] store: ${store.backend}`);
      return store as SiteStore;
    })().catch((error: unknown) => {
      storePromise = null;
      throw new Error(`The site's local store could not be opened: ${(error as Error)?.message || error}`);
    });
  }
  return storePromise;
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

/**
 * Write rendered files into the store. Every path replaced gets a new hash, so the store
 * is always the current site and never a mixture.
 */
export async function writeSite(rendered: RenderedSite, store?: SiteStore): Promise<SiteStore> {
  const target = store || (await siteStore());
  for (const file of rendered.files) {
    const bytes = file.base64 ? Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0)) : encode(file.text ?? '');
    await target.set(file.path.startsWith('/') ? file.path : `/${file.path}`, bytes, file.type);
  }
  await target.settled();
  return target;
}

/** The tree for exactly these paths, taken from what the store now holds. */
export function treeFor(store: SiteStore, paths: string[]): SiteTree {
  const byPath = new Map(store.list().map((entry) => [entry.path, entry]));
  const tree: SiteTree = {};
  for (const path of paths) {
    const entry = byPath.get(path);
    if (!entry) continue;
    tree[path] = { sha256: entry.hash, size: entry.size, type: entry.type };
  }
  return tree;
}

// ---- what is not synced yet ------------------------------------------------
// A path list, not a byte count: it is what the badge can honestly say, and it is small
// enough to keep in localStorage so the count survives a reload or another tab.

const PENDING_KEY = 'wiki3.site.pending';

export function pendingPaths(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((path) => typeof path === 'string') : [];
  } catch {
    return [];
  }
}

function setPending(paths: string[]): void {
  localStorage.setItem(PENDING_KEY, JSON.stringify([...new Set(paths)].sort()));
}

export function markPending(...paths: string[]): void {
  setPending([...pendingPaths(), ...paths]);
}

export function clearPending(): void {
  localStorage.removeItem(PENDING_KEY);
}

// ---- the badge -------------------------------------------------------------
// A saved page that was not synced has to say so. This is that: it stays until the site
// is synced, and clicking it is the deliberate act that syncs.

export function refreshSyncBadge(onSync: () => void): void {
  const paths = pendingPaths();
  const existing = document.getElementById('wiki3-sync-badge');

  if (!paths.length) {
    existing?.remove();
    return;
  }

  const badge = (existing || document.createElement('button')) as HTMLButtonElement;
  // Count pages, not paths: a saved notebook is one page and its source, and "2 pages
  // saved" for one notebook would be a lie about what has to be synced.
  const pageCount = paths.filter((path) => path.endsWith('.html')).length || paths.length;
  badge.id = 'wiki3-sync-badge';
  badge.setAttribute('type', 'button');
  badge.title = paths.slice(0, 12).join('\n') + (paths.length > 12 ? `\n… ${paths.length - 12} more` : '');
  badge.textContent =
    `${pageCount} page${pageCount === 1 ? '' : 's'} saved here, not on Cloudflare — Sync`;
  badge.style.cssText =
    'position:fixed;right:16px;bottom:16px;z-index:9999;max-width:26rem;padding:8px 12px;border-radius:6px;' +
    'border:1px solid #b98900;background:#fff8e1;color:#4a3a00;cursor:pointer;text-align:left;' +
    'font:13px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.2)';

  const run = () => {
    badge.disabled = true;
    Promise.resolve(onSync()).finally(() => {
      badge.disabled = false;
      refreshSyncBadge(onSync);
    });
  };
  badge.onclick = run;
  if (!existing) document.body.append(badge);
}

// ---- saving ----------------------------------------------------------------

export interface SaveOptions {
  contents: ContentsLike;
  /** Put the sync badge back on screen; the caller owns what it does when clicked. */
  onSync: () => void;
}

/**
 * Render one notebook into the store and mark it unsynced. Returns the paths written.
 *
 * If the notebook's saved JSON is byte-for-byte what produced the stored page, nothing is
 * written and nothing is marked: a save that changed nothing should not queue a sync.
 */
export async function storeSavedNotebook(path: string, options: SaveOptions): Promise<string[]> {
  const store = await siteStore();
  const renderer = await rendererIdentity(await rendererIdentitySource());
  const records = await loadRecords(store);

  const rendered = await renderSite({
    contents: options.contents,
    paths: [path],
    indexes: false,
    cache: {
      renderer,
      records: records.notebooks,
      indexes: records.indexes,
      read: storeReader(store),
    },
  });

  if (!rendered.files.length) {
    console.log(`[wiki3 site] ${path} is unchanged; its page was not rewritten`);
    return [];
  }

  await writeSite(rendered, store);
  await saveRecords(store, {
    version: 1,
    renderer,
    notebooks: { ...records.notebooks, ...rendered.records },
    indexes: records.indexes,
  });

  const written = rendered.files.map((file) => (file.path.startsWith('/') ? file.path : `/${file.path}`));
  markPending(...written);
  refreshSyncBadge(options.onSync);
  return written;
}

/**
 * Store every notebook the drive has, and every directory index. This is what a sync
 * uploads, so it is also what a sync has to be able to re-derive at any time.
 */
export async function storeWholeSite(rendered: RenderedSite): Promise<SiteStore> {
  return writeSite(rendered);
}

/**
 * Re-render and store after every save, for the notebooks this app opens.
 *
 * The debounce is per file, and saves are serialised per file, so two saves in a row end
 * with the store holding the second one.
 */
export function watchNotebookSaves(tracker: any, options: SaveOptions): void {
  const watched = new WeakSet<object>();
  const timers = new Map<string, number>();
  const running = new Map<string, Promise<unknown>>();

  const run = (path: string) => {
    const previous = running.get(path);
    const next = (previous ? previous.catch(() => undefined) : Promise.resolve())
      .then(async () => {
        await storeSavedNotebook(path, options);
      })
      .catch((error: unknown) => {
        console.error('[wiki3 site] save did not reach the store', error);
        notice(`${path} saved, but its page could not be updated here: ${(error as Error)?.message || error}`);
      })
      .finally(() => {
        if (running.get(path) === next) running.delete(path);
      });
    running.set(path, next);
  };

  const watch = (panel: any) => {
    const context = panel?.context;
    if (!context || watched.has(context)) return;
    watched.add(context);
    context.saveState.connect((_sender: unknown, state: string) => {
      if (state !== 'completed') return;
      const existing = timers.get(context.path);
      if (existing) window.clearTimeout(existing);
      timers.set(
        context.path,
        window.setTimeout(() => {
          timers.delete(context.path);
          run(context.path);
        }, 400),
      );
    });
  };

  tracker.currentChanged.connect((_sender: unknown, panel: any) => {
    if (panel) watch(panel);
  });
  if (tracker.currentWidget) watch(tracker.currentWidget);

  refreshSyncBadge(options.onSync);
}

function notice(message: string): void {
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.textContent = message;
  box.style.cssText =
    'position:fixed;right:16px;bottom:64px;z-index:9999;max-width:26rem;padding:8px 12px;border-radius:6px;' +
    'background:#7a1f1f;color:#fff;font:13px/1.45 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25)';
  document.body.append(box);
  window.setTimeout(() => box.remove(), 9000);
}
