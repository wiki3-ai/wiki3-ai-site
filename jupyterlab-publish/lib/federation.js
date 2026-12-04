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
import { registerGitCommands } from './git-commands';
import { openSetup, promoteDraftToLive, publishingIdentity, publishSiteFromDrive, signIn, signOut, } from './site-publish';
import { loadEngine, pendingPageCount, watchNotebookSaves } from './save-publish';
import { createSiteUi } from './site-ui';
import { SITE_SETTINGS_DEFAULTS, readSiteSettings, watchSiteSettings } from './site-settings';
/** Publish now: the whole site, from what this browser holds. */
export const PUBLISH_SITE = 'wiki3:site:publish';
/** Look at the pages without publishing. */
export const PREVIEW_SITE = 'wiki3:site:preview';
/** Open the site in a new tab. */
export const OPEN_SITE = 'wiki3:site:open';
/** Sign in / out of the Cloudflare account that owns the site. */
export const SIGN_IN = 'wiki3:site:sign-in';
export const SIGN_OUT = 'wiki3:site:sign-out';
/** Create the OAuth client this site publishes with. */
export const PUBLISHER_SETUP = 'wiki3:site:setup';
/** Who publishes: a Cloudflare account, or a key this browser holds. */
export const PUBLISHING_IDENTITY = 'wiki3:site:identity';
/** Point the live site at the draft tree. The cheap, deliberate publish. */
export const PROMOTE_DRAFT = 'wiki3:site:promote';
/** Open these settings in the Settings Editor. */
export const SITE_SETTINGS = 'wiki3:site:settings';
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
                // Taken from the shared scope, never bundled: a second copy of apputils would mean
                // a second set of token identities, and a dialog opened against the wrong one
                // simply never appears.
                const apputils = await importShared('@jupyterlab/apputils').catch(() => null);
                const lumino = await importShared('@lumino/widgets').catch(() => null);
                const statusModule = await importShared('@jupyterlab/statusbar').catch(() => null);
                const settingModule = await importShared('@jupyterlab/settingregistry').catch(() => null);
                const mainMenuModule = await importShared('@jupyterlab/mainmenu').catch(() => null);
                const { INotebookTracker } = notebookModule;
                const optional = [];
                if (apputils?.ICommandPalette)
                    optional.push(['palette', apputils.ICommandPalette]);
                if (settingModule?.ISettingRegistry)
                    optional.push(['settings', settingModule.ISettingRegistry]);
                if (mainMenuModule?.IMainMenu)
                    optional.push(['mainMenu', mainMenuModule.IMainMenu]);
                if (statusModule?.IStatusBar)
                    optional.push(['statusBar', statusModule.IStatusBar]);
                const plugin = {
                    id: '@wiki3-ai/jupyterlab-publish:plugin',
                    description: 'Version control for the drive, and publishing the site from it',
                    autoStart: true,
                    requires: [INotebookTracker].filter(Boolean),
                    optional: optional.map(([, token]) => token),
                    activate: (app, tracker, ...given) => {
                        const service = {};
                        optional.forEach(([name], index) => {
                            service[name] = given[index];
                        });
                        const palette = service.palette;
                        const settingRegistry = service.settings;
                        const mainMenu = service.mainMenu;
                        const statusBar = service.statusBar;
                        console.log('[wiki3-extension] Extension activated');
                        let settings = { ...SITE_SETTINGS_DEFAULTS };
                        const ui = createSiteUi({
                            app,
                            apputils,
                            Widget: lumino?.Widget,
                            statusBar,
                            onClick: () => void app.commands.execute(PUBLISH_SITE),
                        });
                        // ---- publishing --------------------------------------------------
                        // One publish at a time: two uploads of the same site would race, and the
                        // second would be answering a question the first had already settled.
                        let inflight = null;
                        const publish = (options = {}) => {
                            if (inflight)
                                return inflight;
                            inflight = publishSiteFromDrive({
                                contents: app.serviceManager.contents,
                                ui,
                                // "Live" is the host's own content, which is what an author means by
                                // publishing; "draft" is the one setting that sends work elsewhere.
                                target: settings.target === 'draft' ? 'draft' : undefined,
                                previewOnly: options.previewOnly,
                                showDetails: settings.showDetails,
                            })
                                .catch(() => null)
                                .finally(() => {
                                inflight = null;
                            });
                            return inflight;
                        };
                        const showPending = (count) => {
                            if (!count)
                                return;
                            ui.set({
                                phase: 'pending',
                                label: `${count} page${count === 1 ? '' : 's'} to publish`,
                                detail: `${count} page(s) are stored in this browser but not on the server yet`,
                            });
                        };
                        let timer = 0;
                        /**
                         * Publish after a save, or say why it cannot.
                         *
                         * Signing in opens a Cloudflare consent popup, and a popup opened from a timer
                         * -- a few seconds after a keystroke -- is a popup the browser blocks. So an
                         * unattended publish only runs when this tab already holds a session; when it
                         * does not, the save still happened, the status bar says what is waiting, and
                         * the notification's Sign in button is the user gesture that makes consent work.
                         */
                        const publishUnattended = async () => {
                            // A key signs in this tab with no popup, so publishing after a save needs no
                            // gesture for it. Only a fresh browser with neither credential has to be
                            // asked, and only once -- the answer is stored.
                            const engine = await loadEngine().catch(() => null);
                            const key = await engine?.siteIdentity?.().catch(() => null);
                            if (engine?.signedIn?.() || key || !engine) {
                                await publish();
                                return;
                            }
                            ui.notify('warning', 'Saved here. Say how this site should be published.', [
                                { label: 'Publishing identity…', run: () => void publishingIdentity(ui) },
                                {
                                    label: 'Sign in with Cloudflare',
                                    run: () => void signIn(ui, { clientId: settings.clientId, accountId: settings.accountId }).then((ok) => (ok ? publish() : undefined)),
                                },
                            ]);
                        };
                        const schedulePublish = () => {
                            window.clearTimeout(timer);
                            const delay = Math.max(0, settings.publishDelay) * 1000;
                            timer = window.setTimeout(() => void publishUnattended(), delay);
                        };
                        // Commit, revert and history for the open file. File commands, so they are
                        // on the file (context menu) and in the palette, not on a toolbar.
                        registerGitCommands(app, tracker, palette);
                        app.commands.addCommand(PUBLISH_SITE, {
                            label: 'Publish the site',
                            caption: 'Render and upload every notebook on this drive, and make that tree live',
                            isEnabled: () => inflight === null,
                            execute: () => publish(),
                        });
                        app.commands.addCommand(PREVIEW_SITE, {
                            label: 'Preview the site',
                            caption: 'Render the pages and show them; nothing is published',
                            isEnabled: () => inflight === null,
                            execute: () => publish({ previewOnly: true }),
                        });
                        app.commands.addCommand(OPEN_SITE, {
                            label: 'Open the published site',
                            caption: 'Open this site in a new tab',
                            execute: () => window.open(location.origin, '_blank', 'noopener'),
                        });
                        app.commands.addCommand(SIGN_IN, {
                            label: 'Sign in to Cloudflare',
                            caption: 'The account that owns this site; needed before it can be published',
                            execute: () => signIn(ui, { clientId: settings.clientId, accountId: settings.accountId }).then((ok) => {
                                // Signing in is the answer to "why did my save not publish?", so finish
                                // what the author was doing rather than making them save again.
                                if (ok && pendingPageCount())
                                    schedulePublish();
                                return ok;
                            }),
                        });
                        app.commands.addCommand(SIGN_OUT, {
                            label: 'Sign out of Cloudflare',
                            execute: () => signOut(ui),
                        });
                        app.commands.addCommand(PUBLISHING_IDENTITY, {
                            label: 'Publishing identity…',
                            caption: 'Publish with a key this browser holds, or see which identity the site accepts',
                            execute: () => publishingIdentity(ui).catch(() => undefined),
                        });
                        app.commands.addCommand(PUBLISHER_SETUP, {
                            label: 'Publisher setup…',
                            caption: 'Create the OAuth client this site publishes with',
                            execute: () => openSetup(),
                        });
                        app.commands.addCommand(PROMOTE_DRAFT, {
                            label: 'Promote the draft to live',
                            caption: 'Make the live site serve the tree the draft already holds; uploads nothing',
                            isEnabled: () => inflight === null,
                            execute: () => promoteDraftToLive(ui).catch(() => null),
                        });
                        app.commands.addCommand(SITE_SETTINGS, {
                            label: 'Site publishing settings…',
                            caption: 'Publishing after save, and the rest of the site settings',
                            execute: () => {
                                // The Settings Editor's own command, so the setting lives in a real,
                                // diffable JSON file instead of somewhere only this extension knows.
                                void app.commands.execute('settingeditor:open', { query: 'Site publishing' }).catch(() => {
                                    ui.notify('info', 'Open Settings → Site publishing from the Settings menu.');
                                });
                            },
                        });
                        [
                            PUBLISH_SITE,
                            PREVIEW_SITE,
                            OPEN_SITE,
                            SIGN_IN,
                            SIGN_OUT,
                            PUBLISHING_IDENTITY,
                            PUBLISHER_SETUP,
                            PROMOTE_DRAFT,
                            SITE_SETTINGS,
                        ].forEach((command) => palette?.addItem({ command, category: 'Site' }));
                        // ---- the Site menu ------------------------------------------------
                        // Built from `@lumino/widgets`' Menu, which orders items by insertion: the
                        // `addGroup(items, rank)` helper is a newer lumino than the one a JupyterLite
                        // app may share, and asking for it is how this extension failed to load once.
                        if (mainMenu && lumino?.Menu) {
                            try {
                                const menu = new lumino.Menu({ commands: app.commands });
                                menu.id = 'jp-mainmenu-wiki3-site';
                                menu.title.label = 'Site';
                                menu.addItem({ command: PUBLISH_SITE });
                                menu.addItem({ command: PREVIEW_SITE });
                                menu.addItem({ command: OPEN_SITE });
                                menu.addItem({ type: 'separator' });
                                menu.addItem({ command: SIGN_IN });
                                menu.addItem({ command: SIGN_OUT });
                                menu.addItem({ command: PUBLISHING_IDENTITY });
                                menu.addItem({ type: 'separator' });
                                menu.addItem({ command: PROMOTE_DRAFT });
                                menu.addItem({ command: PUBLISHER_SETUP });
                                menu.addItem({ command: SITE_SETTINGS });
                                mainMenu.addMenu(menu, { rank: 60 });
                            }
                            catch (error) {
                                console.warn('[wiki3 site] could not add the Site menu', error);
                            }
                        }
                        // ---- saving publishes --------------------------------------------
                        // A saved notebook is a page in this browser; with publishing on, it is a page
                        // on the site a moment later. That is the whole interaction: no button to
                        // remember, and the status bar says what happened.
                        watchNotebookSaves(tracker, {
                            contents: app.serviceManager.contents,
                            onPending: (count, changed) => {
                                showPending(count);
                                if (changed && settings.autoPublish)
                                    schedulePublish();
                            },
                            onError: (message) => ui.notify('warning', message),
                        });
                        // ---- settings ------------------------------------------------------
                        void readSiteSettings(settingRegistry).then((loaded) => {
                            settings = loaded;
                            if (!loaded.clientId && !loaded.accountId)
                                return;
                            // A client id in the settings is an expert's override; hand it to the engine
                            // so the two do not disagree about who is signing in.
                            void loadEngine()
                                .then((engine) => engine.saveConfig({
                                ...(loaded.clientId ? { clientId: loaded.clientId } : {}),
                                ...(loaded.accountId ? { accountId: loaded.accountId } : {}),
                            }))
                                .catch(() => undefined);
                        });
                        void watchSiteSettings(settingRegistry, (loaded) => {
                            settings = loaded;
                        });
                        // ---- first paint ---------------------------------------------------
                        // Pending pages survive a reload, so the status bar says so from the start.
                        // They are published on the next save rather than at load: a consent popup on
                        // startup would be the kind of thing that makes people turn a feature off.
                        void app.restored
                            .catch(() => undefined)
                            .then(() => {
                            const count = pendingPageCount();
                            if (count)
                                showPending(count);
                            else
                                ui.set({ phase: 'ready', label: 'Site', detail: 'Everything saved here is published' });
                        });
                        // The site's Publish button lands here with `?wiki3=publish`. A port-forward or
                        // a link shortener may percent-encode the `=`, so the check is on the decoded
                        // query and also accepts a bare `?publish`.
                        const asked = decodeURIComponent(location.search || '');
                        if (/[?&](wiki3=publish|publish(=[^&]*)?)($|&)/.test(asked)) {
                            // Wait for the drive to be restored; publishing before it is would publish
                            // an empty site.
                            void app.restored
                                .catch(() => undefined)
                                .then(() => publish());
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