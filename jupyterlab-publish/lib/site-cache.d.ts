/**
 * What was rendered last time, and by what.
 *
 * A sync should render a notebook because the notebook changed, not because a sync
 * happened. That needs two facts per notebook -- the hash of the source, and the identity
 * of the thing that rendered it -- kept somewhere that survives a reload. Both live here,
 * in the site's own store, next to the pages they describe.
 *
 * The renderer's identity is a hash of the code that does the rendering (the extension
 * bundle) folded together with the stylesheet it inlines, because a page is made of both.
 * If the bundle cannot be read, the deployed package version stands in for it: coarser,
 * so it re-renders more often than it must, but never wrongly reuses a page.
 */
export interface SiteStore {
    set(path: string, data: Uint8Array, type?: string): Promise<string>;
    settled(): Promise<void>;
    list(): Array<{
        path: string;
        hash: string;
        size: number;
        type: string;
        demo?: boolean;
    }>;
    bytes(path: string): Promise<{
        path: string;
        bytes: Uint8Array;
        type: string;
        hash: string;
    } | null>;
    read(hash: string): Promise<Uint8Array | null>;
    backend: string;
}
export interface NotebookRecord {
    /** sha256 of the notebook as it was read from the drive. */
    sourceHash: string;
    /** What it rendered to: the title is part of the index, so it has to be kept. */
    title: string;
    dir: string;
    /** Identity of the renderer that produced the stored page. */
    renderedWith: string;
    /** The drive's own stamp, for the fast path that skips even reading the file. */
    modified?: string;
    size?: number;
}
export interface RenderRecords {
    version: 1;
    renderer: string;
    notebooks: Record<string, NotebookRecord>;
    /** dir -> signature of what that index lists (paths + titles). */
    indexes: Record<string, {
        signature: string;
    }>;
}
export declare const RECORDS_PATH = "/.wiki3/render.json";
export declare function emptyRecords(): RenderRecords;
export declare function sha256Hex(input: string | Uint8Array): Promise<string>;
export declare function loadRecords(store: SiteStore): Promise<RenderRecords>;
export declare function saveRecords(store: SiteStore, records: RenderRecords): Promise<void>;
/** Read a stored file's text, or null. Pages and sources are written as text. */
export declare function storeReader(store: SiteStore): (path: string) => Promise<string | null>;
/**
 * Identity of the rendering: the code, plus the stylesheet it inlines.
 *
 * Two pages rendered by different bundles are different pages even if the notebook did not
 * change; so is a page rendered before and after a theme change, because the collected CSS
 * is part of what was written.
 */
export declare function rendererIdentity(appCss: string): Promise<string>;
//# sourceMappingURL=site-cache.d.ts.map