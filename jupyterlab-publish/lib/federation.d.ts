/**
 * Module Federation wrapper for the wiki3 JupyterLite extension.
 *
 * Two jobs, both about files on this drive. Version control for the file you are looking
 * at (commit, revert, history) so edits are recoverable. And publishing the site: the
 * pages are rendered here, from these notebooks, through this app's renderers, and made
 * live by the account that owns the site. The site's own Publish button hands off to that
 * command -- there is no notebook toolbar button, because a page is not a notebook.
 */
/** The command the site's Publish button runs, and the palette offers. */
export declare const PUBLISH_SITE = "wiki3:site:publish";
/** Point the published site (wiki3.dev) at the tree this browser has. */
export declare const PUBLISH_LIVE = "wiki3:site:live";
declare const container: {
    init: (sharedScope: any) => Promise<void>;
    get: (module: string) => Promise<() => Promise<{
        __esModule: boolean;
        default: any[];
    }>>;
    sharedScope: any;
};
export default container;
//# sourceMappingURL=federation.d.ts.map