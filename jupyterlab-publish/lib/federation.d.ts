/**
 * Module Federation wrapper for the wiki3 JupyterLite extension.
 *
 * Two jobs, both about files on this drive. Version control for the file you are looking
 * at (commit, revert, history) so edits are recoverable. And publishing the site: the
 * pages are rendered here, from these notebooks, through this app's renderers, and made
 * live by the account that owns the site. The site's own Publish button hands off to that
 * command -- there is no notebook toolbar button, because a page is not a notebook.
 *
 * Publishing presents itself the way the rest of JupyterLab does: a status bar item that
 * is always truthful, commands in a Site menu and the palette, settings in the Settings
 * Editor, and news in the notification centre. Saving a notebook publishes it, so for an
 * author the feature is "save", and the site is never out of date by accident.
 */
/** Publish now: the whole site, from what this browser holds. */
export declare const PUBLISH_SITE = "wiki3:site:publish";
/** Look at the pages without publishing. */
export declare const PREVIEW_SITE = "wiki3:site:preview";
/** Open the site in a new tab. */
export declare const OPEN_SITE = "wiki3:site:open";
/** Sign in / out of the Cloudflare account that owns the site. */
export declare const SIGN_IN = "wiki3:site:sign-in";
export declare const SIGN_OUT = "wiki3:site:sign-out";
/** Create the OAuth client this site publishes with. */
export declare const PUBLISHER_SETUP = "wiki3:site:setup";
/** Who publishes: a Cloudflare account, or a key this browser holds. */
export declare const PUBLISHING_IDENTITY = "wiki3:site:identity";
/** Point the live site at the draft tree. The cheap, deliberate publish. */
export declare const PROMOTE_DRAFT = "wiki3:site:promote";
/** Open these settings in the Settings Editor. */
export declare const SITE_SETTINGS = "wiki3:site:settings";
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