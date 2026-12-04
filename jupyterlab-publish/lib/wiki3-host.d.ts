/**
 * Handing a generated site to the browser-origin control page.
 *
 * The control page (a Cloudflare Worker + tab) is where the content-addressed store,
 * the blob upload and the Cloudflare publish already live. This module opens that page,
 * waits for its `wiki3-ready` handshake and posts the files, so the notebook side only
 * has to produce HTML.
 */
export interface BundleFile {
    path: string;
    text?: string;
    base64?: string;
    type?: string;
}
export interface MountResult {
    count: number;
    files: string[];
}
/** Deployment default; publishers can override it in the extension settings. */
export declare const DEFAULT_HOST = "https://wiki3-browser-origin.jim-2ad.workers.dev";
export interface OpenOptions {
    host?: string;
    /** Origin allowed to post bundles at the page, i.e. this JupyterLite. */
    allowOrigin?: string;
    timeoutMs?: number;
}
/**
 * Open the control page and resolve once it says it is listening. The page includes
 * `?allow=<this origin>` so it accepts the bundle below without widening its default.
 */
export declare function openControlPage({ host, allowOrigin, timeoutMs }?: OpenOptions): Promise<Window>;
/** Post the files and wait for the page to confirm what it mounted. */
export declare function sendBundle(popup: Window, files: BundleFile[], { timeoutMs }?: {
    timeoutMs?: number | undefined;
}): Promise<MountResult>;
/** Open, hand over, and report what the page ended up holding. */
export declare function publishToHost(files: BundleFile[], options?: OpenOptions): Promise<MountResult>;
//# sourceMappingURL=wiki3-host.d.ts.map