/**
 * Build the site from the browser's drive, in the browser.
 *
 * The drive is the source of truth: the notebooks a reader sees, the notebooks the author
 * edits, and the notebooks that get published are the same files. That is the point of
 * doing this here rather than in the build -- a save is enough for the page to be current,
 * and there is no second copy to fall out of step with.
 *
 * Pages come from the HTML exporter: the same renderer that writes a downloaded page
 * writes a published one, differing only in the template it is handed. Anything else
 * would be a second definition of what a notebook looks like.
 */
import { NotebookRecord } from './site-cache';
import type { BundleFile } from './wiki3-publish';
/** The slice of the contents service this module reads. */
export interface ContentsLike {
    get(path: string, options?: {
        content?: boolean;
        format?: 'json' | 'text' | 'base64';
    }): Promise<any>;
}
export interface SiteRenderOptions {
    contents: ContentsLike;
    /** Limit the render to these notebooks, for a save that only changed one. */
    paths?: string[];
    /** Skip the directory indexes. A one-page update does not change them. */
    indexes?: boolean;
    onStatus?: (text: string) => void;
    /**
     * What the last pass knew. With it, a notebook whose source has not changed is not
     * rendered again -- its page is still in the store, under its own content hash.
     */
    cache?: {
        /** Identity of the renderer (code + stylesheet). */
        renderer: string;
        records: Record<string, NotebookRecord>;
        /** Signatures of the directory indexes from the last pass. */
        indexes?: Record<string, {
            signature: string;
        }>;
        /** Read a stored file's text, for the pages that do not need rendering again. */
        read: (path: string) => Promise<string | null>;
    };
}
export interface RenderedPage {
    /** Path the page is published at, e.g. `/wiki/map.html`. */
    path: string;
    title: string;
    /** Absent when the page was reused from the store: its HTML did not change. */
    html?: string;
}
export interface RenderedSite {
    /** Only what this pass rendered. Everything else is already in the store. */
    files: BundleFile[];
    /** Every path the site is made of, rendered now or reused. */
    paths: string[];
    pages: RenderedPage[];
    notebooks: number;
    /** How many notebooks actually had to be rendered. */
    rendered: number;
    /** For the next pass: what was rendered, and from which source. */
    records: Record<string, NotebookRecord>;
    /** For the next pass: signature of each directory index. */
    indexes: Record<string, {
        signature: string;
    }>;
}
/**
 * Everything the site is made of, built from the drive.
 *
 * The notebook sources travel with their pages so a published copy is not a dead end:
 * the download link on a page hands back the file the page was rendered from, not the
 * copy that happened to be in the build.
 */
export declare function renderSite(options: SiteRenderOptions): Promise<RenderedSite>;
/** The HTML for a preview of one page: the same page, minus what a blob URL cannot load. */
export declare function pageHtml(site: RenderedSite, path?: string): string | null;
/** The same, already stripped for a `blob:`/`srcdoc` preview. */
export declare function previewOf(site: RenderedSite, path?: string): string | null;
//# sourceMappingURL=site-render.d.ts.map