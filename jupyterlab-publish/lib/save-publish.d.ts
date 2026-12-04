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
import { ContentsLike, RenderedSite } from './site-render';
import { SiteStore } from './site-cache';
export type { SiteStore };
export interface TreeEntry {
    sha256: string;
    size: number;
    type: string;
}
export type SiteTree = Record<string, TreeEntry>;
export { loadEngine } from './wiki3-publish';
export declare function siteStore(): Promise<SiteStore>;
/**
 * Write rendered files into the store. Every path replaced gets a new hash, so the store
 * is always the current site and never a mixture.
 */
export declare function writeSite(rendered: RenderedSite, store?: SiteStore): Promise<SiteStore>;
/** The tree for exactly these paths, taken from what the store now holds. */
export declare function treeFor(store: SiteStore, paths: string[]): SiteTree;
export declare function pendingPaths(): string[];
export declare function markPending(...paths: string[]): void;
export declare function clearPending(): void;
/** How many pages are stored here but not on the server yet. */
export declare function pendingPageCount(): number;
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
export declare function storeSavedNotebook(path: string, options: SaveOptions): Promise<string[]>;
/**
 * Store every notebook the drive has, and every directory index. This is what a sync
 * uploads, so it is also what a sync has to be able to re-derive at any time.
 */
export declare function storeWholeSite(rendered: RenderedSite): Promise<SiteStore>;
/**
 * Re-render and store after every save, for the notebooks this app opens.
 *
 * The debounce is per file, and saves are serialised per file, so two saves in a row end
 * with the store holding the second one.
 */
export declare function watchNotebookSaves(tracker: any, options: SaveOptions): void;
//# sourceMappingURL=save-publish.d.ts.map