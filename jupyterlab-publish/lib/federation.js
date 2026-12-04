/**
 * Module Federation wrapper for the wiki3 JupyterLite extension.
 *
 * Two jobs, both about files on this drive. Version control for the file you are looking
 * at (commit, revert, history) so edits are recoverable. And publishing the site: the
 * pages are rendered here, from these notebooks, through this app's renderers, and made
 * live by the account that owns the site. The site's own Publish button hands off to that
 * command -- there is no notebook toolbar button, because a page is not a notebook.
 */
import { registerGitCommands } from './git-commands';
import { isDraftingHost, promoteSiteToLive, publishSiteFromDrive, showDraftingNotice, } from './site-publish';
import { watchNotebookSaves } from './save-publish';
/** The command the site's Publish button runs, and the palette offers. */
export const PUBLISH_SITE = 'wiki3:site:publish';
/** Point the published site (wiki3.dev) at the tree this browser has. */
export const PUBLISH_LIVE = 'wiki3:site:live';
// Type-safe window access
const win = window;
console.log('[wiki3-extension/federation] Setting up Module Federation container');
const scope = '@wiki3-ai/jupyterlab-publish';
// Helper to get a module from the shared scope
async function importShared(pkg) {
    const sharedScope = container.sharedScope;
    if (!sharedScope) {
        throw new Error(`[wiki3-extension] Shared scope not initialized for ${pkg}`);
    }
    const versions = sharedScope[pkg];
    if (!versions) {
        console.warn(`[wiki3-extension] Shared module ${pkg} not found in shared scope`);
        return null;
    }
    const versionKeys = Object.keys(versions);
    if (versionKeys.length === 0) {
        throw new Error(`[wiki3-extension] No versions available for ${pkg}`);
    }
    const version = versions[versionKeys[0]];
    const factory = version?.get;
    if (typeof factory !== 'function') {
        throw new Error(`[wiki3-extension] Module ${pkg} has no factory function`);
    }
    let result = factory();
    if (result && typeof result.then === 'function')
        result = await result;
    if (typeof result === 'function')
        result = result();
    console.log(`[wiki3-extension] Loaded ${pkg}`);
    return result;
}
// Module Federation container API
const container = {
    init: (sharedScope) => {
        console.log('[wiki3-extension/federation] init() called');
        if (!win._JUPYTERLAB)
            win._JUPYTERLAB = {};
        container.sharedScope = sharedScope;
        return Promise.resolve();
    },
    get: async (module) => {
        console.log(`[wiki3-extension/federation] get() called for module: ${module}`);
        if (module === './extension') {
            return async () => {
                const notebookModule = await importShared('@jupyterlab/notebook');
                // The palette is the one place a user reliably finds a command, so ask for it.
                const apputils = await importShared('@jupyterlab/apputils').catch(() => null);
                const { INotebookTracker } = notebookModule;
                const ICommandPalette = apputils?.ICommandPalette;
                // Named rather than positional: `activate` receives injections in the order of
                // `requires`, and one more optional service should not reshuffle the arguments.
                const optional = [];
                if (ICommandPalette)
                    optional.push(['palette', ICommandPalette]);
                const plugin = {
                    id: '@wiki3-ai/jupyterlab-publish:plugin',
                    description: 'Version control for the drive, and publishing the site from it',
                    autoStart: true,
                    requires: [INotebookTracker, ...optional.map(([, token]) => token)],
                    activate: (app, tracker, ...given) => {
                        const service = {};
                        optional.forEach(([name], index) => {
                            service[name] = given[index];
                        });
                        const palette = service.palette;
                        console.log('[wiki3-extension] Extension activated');
                        // HTML export is `jupyterlite-html-exporter`'s job (MathJax, Shiki, minijinja
                        // templates), registered by that extension into JupyterLite's export registry.
                        // Registering a second `HTML` here would silently shadow it: the registry is a
                        // Map keyed by the format name, so the last plugin to activate wins.
                        // Commit, revert and history for the open file. File commands, so they are
                        // on the file (context menu) and in the palette, not on a toolbar.
                        registerGitCommands(app, tracker, palette);
                        // The site: render every notebook on this drive, in this browser, and make
                        // that tree live. Runs from the site's Publish button (which opens this app
                        // with `?wiki3=publish`) and from the palette for a site that has none yet.
                        app.commands.addCommand(PUBLISH_SITE, {
                            label: 'Sync this site to the draft',
                            caption: 'Render and upload the pages this browser holds; the live site is unchanged',
                            isEnabled: () => true,
                            // Neither a sync nor a promotion means anything on the published host: it has
                            // its own drive and no signing secret, so the only useful answer is where the
                            // editor actually lives.
                            execute: async () => {
                                if (!(await isDraftingHost()))
                                    return showDraftingNotice();
                                // The outcome is returned, not swallowed: the Publish button chains the
                                // promotion onto it, and a sync that failed must not promote the old draft.
                                return publishSiteFromDrive({
                                    contents: app.serviceManager.contents,
                                    onSync: () => void app.commands.execute(PUBLISH_SITE),
                                }).catch(() => null);
                            },
                        });
                        palette?.addItem({ command: PUBLISH_SITE, category: 'Wiki3' });
                        // Drafting happens on this host; readers get wiki3.ai. Promoting is a pointer
                        // change, not another publish: the tree is already in the bucket, so this
                        // renders nothing and uploads nothing.
                        app.commands.addCommand(PUBLISH_LIVE, {
                            label: 'Publish this site to wiki3.ai',
                            caption: 'Make the tree this browser has synced the live site',
                            isEnabled: () => true,
                            execute: async () => {
                                if (!(await isDraftingHost()))
                                    return showDraftingNotice();
                                await promoteSiteToLive().catch(() => undefined);
                            },
                        });
                        palette?.addItem({ command: PUBLISH_LIVE, category: 'Wiki3' });
                        console.log('[wiki3-extension] Git commands and site publish registered');
                        // A saved notebook becomes a page in this browser's site store. No request,
                        // no sign-in: the editor is local, and the account is only involved when the
                        // author chooses to sync.
                        watchNotebookSaves(tracker, {
                            contents: app.serviceManager.contents,
                            onSync: () => void app.commands.execute(PUBLISH_SITE),
                        });
                        // The site's Publish button lands here with `?wiki3=publish`. A port-forward
                        // or a link shortener may percent-encode the `=`, so the check is on the
                        // decoded query and also accepts a bare `?publish`.
                        const asked = decodeURIComponent(location.search || '');
                        if (/[?&](wiki3=publish|publish(=[^&]*)?)($|&)/.test(asked)) {
                            // Wait for the drive to be restored. Rendering before it is would publish
                            // an empty site, and a delay long enough to be safe would be a delay the
                            // author has to sit through every time.
                            // Publish means live, so one press does both steps: the sync builds the
                            // tree, the promotion points the live site at it. The second step costs one
                            // request, so there is nothing to gain by making the author ask twice.
                            Promise.resolve(app.restored)
                                .catch(() => undefined)
                                .then(async () => {
                                const synced = await app.commands.execute(PUBLISH_SITE);
                                if (!synced)
                                    return;
                                await app.commands.execute(PUBLISH_LIVE).catch(() => undefined);
                            });
                        }
                    },
                };
                return {
                    __esModule: true,
                    default: [plugin],
                };
            };
        }
        throw new Error(`[wiki3-extension] Unknown module: ${module}`);
    },
    sharedScope: null,
};
export default container;
// Register the container in the global scope for JupyterLite
win._JUPYTERLAB = win._JUPYTERLAB || {};
win._JUPYTERLAB[scope] = container;
console.log('[wiki3-extension/federation] Module Federation container registered for scope:', scope);
//# sourceMappingURL=federation.js.map