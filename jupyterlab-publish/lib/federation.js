/**
 * Module Federation wrapper for the wiki3 JupyterLite extension.
 *
 * What is left here is deliberately small: the commands this extension adds to the
 * Jupyter UX. Version control for the files you edit belongs there; publishing a site
 * does not, so it lives on the site and this bundle has no publish button, no repo
 * picker and no GitHub token handling.
 */
import { registerGitCommands } from './git-commands';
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
                const plugin = {
                    id: '@wiki3-ai/jupyterlab-publish:plugin',
                    description: 'Git commands for the files in this notebook drive',
                    autoStart: true,
                    requires: ICommandPalette ? [INotebookTracker, ICommandPalette] : [INotebookTracker],
                    activate: (app, tracker, palette) => {
                        console.log('[wiki3-extension] Extension activated');
                        // Commit, revert and history for the open file. File commands, so they are
                        // on the file (context menu) and in the palette, not on a toolbar.
                        registerGitCommands(app, tracker, palette);
                        console.log('[wiki3-extension] Git commands registered');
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