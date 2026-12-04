/**
 * Export the open notebook and publish it from this page.
 *
 * Rendering goes through the panel's own rendermime, which is why the exported page
 * looks like the notebook instead of a second-rate re-implementation of it. Uploading
 * and deploying are the engine's job -- this module only produces the files.
 */
import { BundleFile, Wiki3Options, Wiki3Result } from './wiki3-publish';
/** Build the site files for a notebook panel. No network, no side effects. */
export declare function exportNotebook(panel: any): Promise<{
    files: BundleFile[];
    title: string;
    path: string;
}>;
export declare function publishNotebook(panel: any, options?: Wiki3Options): Promise<Wiki3Result & {
    title: string;
}>;
//# sourceMappingURL=notebook-publish.d.ts.map