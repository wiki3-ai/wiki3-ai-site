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
import { loadEngine } from './wiki3-publish';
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

// One loader for one engine: the version query lives in `wiki3-publish.ts`, so the store,
// the publish and the sign-in can never be talking to two different bundles.
export { loadEngine } from './wiki3-publish';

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

// ---- what is waiting -------------------------------------------------------
// A saved page that is not published yet has to be visible, but the place for that is the
// status bar, not a box floating over the notebook. This module knows the count; the
// caller owns how it is shown.

/** How many pages are stored here but not on the server yet. */
export function pendingPageCount(): number {
  const paths = pendingPaths();
  // Count pages, not paths: one saved notebook is a page and its source, and saying "2
  // pages" about one notebook would be a lie about what has to be published.
  return paths.filter((path) => path.endsWith('.html')).length || paths.length;
}

// ---- saving ----------------------------------------------------------------

export interface SaveOptions {
  contents: ContentsLike;
  /**
   * Called with the number of unpublished pages. `changed` is false for the call made when
   * watching starts, which is a state report rather than a save.
   */
  onPending: (count: number, changed: boolean) => void;
  /** Called when a save could not reach the store; nothing else in the app can report it. */
  onError?: (message: string) => void;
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
  options.onPending(pendingPageCount(), true);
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
        options.onError?.(
          `${path} was saved, but its page could not be updated in this browser: ` +
            `${(error as Error)?.message || error}`,
        );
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

  options.onPending(pendingPageCount(), false);
}
