/**
 * Export the open notebook and hand it to the browser-origin control page.
 *
 * Rendering goes through the panel's own rendermime, which is why the exported page
 * looks like the notebook instead of a second-rate re-implementation of it.
 */
import { BundleFile, MountResult, OpenOptions } from './wiki3-host';
/** Build the site files for a notebook panel. No network, no side effects. */
export declare function exportNotebook(panel: any): Promise<{
    files: BundleFile[];
    title: string;
    path: string;
}>;
export declare function publishNotebook(panel: any, options?: OpenOptions): Promise<MountResult & {
    title: string;
}>;
//# sourceMappingURL=notebook-publish.d.ts.map