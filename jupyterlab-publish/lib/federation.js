/**
 * Module Federation wrapper for the jupyterlab-publish extension
 * This allows the extension to be loaded by JupyterLite
 */
import { injectStyles, handlePublish } from './index';
import { publishNotebook } from './notebook-publish';
// Type-safe window access
const win = window;
console.log('[wiki3-publish/federation] Setting up Module Federation container');
const scope = '@wiki3-ai/jupyterlab-publish';
// Settings key for localStorage
const SETTINGS_KEY = 'wiki3-publish-settings';
function loadSettings() {
    try {
        const stored = localStorage.getItem(SETTINGS_KEY);
        return stored ? JSON.parse(stored) : {};
    }
    catch {
        return {};
    }
}
function saveSettings(settings) {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    }
    catch (e) {
        console.warn('[wiki3-publish] Could not save settings:', e);
    }
}
// Helper to get a module from the shared scope
async function importShared(pkg) {
    const sharedScope = container.sharedScope;
    if (!sharedScope) {
        throw new Error(`[wiki3-publish] Shared scope not initialized for ${pkg}`);
    }
    const versions = sharedScope[pkg];
    if (!versions) {
        console.warn(`[wiki3-publish] Shared module ${pkg} not found in shared scope`);
        return null;
    }
    const versionKeys = Object.keys(versions);
    if (versionKeys.length === 0) {
        throw new Error(`[wiki3-publish] No versions available for ${pkg}`);
    }
    // Pick the first available version
    const version = versions[versionKeys[0]];
    const factory = version?.get;
    if (typeof factory !== 'function') {
        throw new Error(`[wiki3-publish] Module ${pkg} has no factory function`);
    }
    // Factory might return a Promise or the module directly
    let result = factory();
    // If it's a promise, await it
    if (result && typeof result.then === 'function') {
        result = await result;
    }
    // If result is a function (Webpack module wrapper), call it to get the actual exports
    if (typeof result === 'function') {
        result = result();
    }
    console.log(`[wiki3-publish] Loaded ${pkg}`);
    return result;
}
// Module Federation container API
const container = {
    init: (sharedScope) => {
        console.log('[wiki3-publish/federation] init() called');
        if (!win._JUPYTERLAB) {
            win._JUPYTERLAB = {};
        }
        container.sharedScope = sharedScope;
        return Promise.resolve();
    },
    get: async (module) => {
        console.log(`[wiki3-publish/federation] get() called for module: ${module}`);
        if (module === './extension') {
            return async () => {
                console.log('[wiki3-publish/federation] Loading dependencies from shared scope');
                // Import dependencies from shared scope
                const notebookModule = await importShared('@jupyterlab/notebook');
                const uiComponents = await importShared('@jupyterlab/ui-components');
                // The palette is the one place a user reliably finds a command, so ask for it.
                const apputils = await importShared('@jupyterlab/apputils').catch(() => null);
                const { INotebookTracker } = notebookModule;
                const ToolbarButton = uiComponents?.ToolbarButton;
                const ICommandPalette = apputils?.ICommandPalette;
                console.log('[wiki3-publish/federation] Dependencies loaded, creating plugin');
                console.log('[wiki3-publish/federation] ToolbarButton available:', !!ToolbarButton);
                // Inject styles
                injectStyles();
                // Helper to create publish handler for a notebook panel
                const createPublishHandler = (panel) => {
                    return () => {
                        handlePublish(() => {
                            const model = panel.model;
                            if (!model) {
                                throw new Error('No notebook model');
                            }
                            return JSON.stringify(model.toJSON(), null, 2);
                        }, () => {
                            // Preserve the full path from JupyterLite
                            const path = panel.context.path;
                            return path || 'notebook.ipynb';
                        }, loadSettings, saveSettings).catch((err) => {
                            console.error('[wiki3-publish] Publish error:', err);
                            alert(`Publish failed: ${err.message}`);
                        });
                    };
                };
                // Create the main plugin
                const plugin = {
                    id: '@wiki3-ai/jupyterlab-publish:plugin',
                    description: 'Publish JupyterLite notebooks directly to GitHub',
                    autoStart: true,
                    requires: ICommandPalette ? [INotebookTracker, ICommandPalette] : [INotebookTracker],
                    activate: (app, tracker, palette) => {
                        console.log('[wiki3-publish] Extension activated');
                        // Command ID
                        const commandId = 'wiki3-publish:publish-notebook';
                        // Register the publish command
                        app.commands.addCommand(commandId, {
                            label: 'Publish to GitHub',
                            caption: 'Publish this notebook to GitHub Pages',
                            execute: () => {
                                const current = tracker.currentWidget;
                                if (current) {
                                    createPublishHandler(current)();
                                }
                                else {
                                    alert('No notebook is currently open');
                                }
                            },
                            isEnabled: () => {
                                return tracker.currentWidget !== null;
                            }
                        });
                        // Add to context menu for notebooks
                        app.contextMenu.addItem({
                            command: commandId,
                            selector: '.jp-Notebook',
                            rank: 100
                        });
                        // Try to add to File menu
                        try {
                            if (app.mainMenu && app.mainMenu.fileMenu) {
                                app.mainMenu.fileMenu.addGroup([{ command: commandId }], 40);
                                console.log('[wiki3-publish] Added to File menu');
                            }
                        }
                        catch (e) {
                            console.log('[wiki3-publish] Could not add to File menu:', e);
                        }
                        // Register settings command
                        app.commands.addCommand('wiki3-publish:settings', {
                            label: 'Publish Settings...',
                            caption: 'Configure GitHub publish settings',
                            execute: () => {
                                showSettingsDialog(loadSettings(), saveSettings);
                            }
                        });
                        // Browser-hosted publishing: render the notebook and publish it from this
                        // page. Nothing is handed to another window -- the engine runs here.
                        const wiki3CommandId = 'wiki3-publish:publish-to-wiki3';
                        app.commands.addCommand(wiki3CommandId, {
                            label: 'Publish page',
                            caption: 'Render this notebook to static HTML and publish it from this browser',
                            execute: async () => {
                                const current = tracker.currentWidget;
                                if (!current) {
                                    alert('No notebook is currently open');
                                    return;
                                }
                                const progress = showPublishProgress(current.context?.path || 'notebook');
                                try {
                                    const settings = loadSettings();
                                    const result = await publishNotebook(current, {
                                        workerName: settings.wiki3WorkerName || undefined,
                                        domain: settings.wiki3Domain || undefined,
                                        onStatus: (text) => progress.setStatus(text),
                                        onLog: (text) => console.log('[wiki3-publish]', text),
                                    });
                                    console.log('[wiki3-publish] published', result.url, `(${result.files} file(s), ${result.uploaded} new blob(s))`);
                                    progress.done(result);
                                }
                                catch (err) {
                                    const message = String(err?.message || err);
                                    console.error('[wiki3-publish] wiki3 publish error:', err);
                                    // "no client configured" and "that client is gone" are both fixed by
                                    // the same one-time page, so offer it rather than describing it.
                                    progress.fail(message, /client|oauth/i.test(message));
                                }
                            },
                            isEnabled: () => tracker.currentWidget !== null
                        });
                        app.contextMenu.addItem({ command: wiki3CommandId, selector: '.jp-Notebook', rank: 101 });
                        palette?.addItem({ command: wiki3CommandId, category: 'Publish' });
                        palette?.addItem({ command: commandId, category: 'Publish' });
                        try {
                            app.mainMenu?.fileMenu?.addGroup([{ command: wiki3CommandId }], 41);
                        }
                        catch (e) {
                            console.log('[wiki3-publish] Could not add wiki3 command to File menu:', e);
                        }
                        // Try to add settings to Settings menu
                        try {
                            if (app.mainMenu && app.mainMenu.settingsMenu) {
                                app.mainMenu.settingsMenu.addGroup([{ command: 'wiki3-publish:settings' }], 100);
                                console.log('[wiki3-publish] Added to Settings menu');
                            }
                        }
                        catch (e) {
                            console.log('[wiki3-publish] Could not add to Settings menu:', e);
                        }
                        // Add publish button to each notebook's toolbar
                        tracker.widgetAdded.connect((_sender, panel) => {
                            console.log('[wiki3-publish] Notebook panel added, inserting publish button');
                            let widget;
                            if (ToolbarButton) {
                                // Use proper ToolbarButton from JupyterLab
                                widget = new ToolbarButton({
                                    label: 'Publish',
                                    tooltip: 'Publish this notebook (browser → Cloudflare)',
                                    // One button, one destination: the toolbar is for the product's publish.
                                    // GitHub keeps its command and palette entry.
                                    onClick: () => app.commands.execute(wiki3CommandId)
                                });
                                console.log('[wiki3-publish] Created ToolbarButton widget');
                            }
                            else {
                                // Fallback: create a minimal widget-like wrapper
                                const btn = document.createElement('button');
                                btn.className = 'wiki3-publish-btn jp-ToolbarButtonComponent jp-mod-minimal';
                                btn.title = 'Publish this notebook to GitHub';
                                btn.innerHTML = `
                  <span class="jp-ToolbarButtonComponent-icon">${getUploadIconSvg()}</span>
                  <span class="jp-ToolbarButtonComponent-label">Publish</span>
                `;
                                btn.addEventListener('click', () => app.commands.execute(wiki3CommandId));
                                const wrapper = document.createElement('div');
                                wrapper.className = 'jp-ToolbarButton';
                                wrapper.appendChild(btn);
                                widget = {
                                    node: wrapper,
                                    addClass: function (cls) { this.node.classList.add(cls); },
                                    hasClass: function (cls) { return this.node.classList.contains(cls); },
                                    removeClass: function (cls) { this.node.classList.remove(cls); },
                                    dispose: function () {
                                        this.isDisposed = true;
                                        this.node.remove();
                                    },
                                    isDisposed: false,
                                    id: 'wiki3-publish-btn-' + Date.now()
                                };
                                console.log('[wiki3-publish] Created fallback widget');
                            }
                            // Insert into toolbar
                            try {
                                // Try to insert after the save button (usually position 2-4)
                                const inserted = panel.toolbar.insertItem(5, 'publish-github', widget);
                                if (!inserted) {
                                    panel.toolbar.addItem('publish-github', widget);
                                }
                                console.log('[wiki3-publish] Publish button added to toolbar');
                            }
                            catch (e) {
                                console.error('[wiki3-publish] Error adding toolbar button:', e);
                                // Try addItem as fallback
                                try {
                                    panel.toolbar.addItem('publish-github', widget);
                                    console.log('[wiki3-publish] Publish button added via addItem fallback');
                                }
                                catch (e2) {
                                    console.error('[wiki3-publish] Fallback also failed:', e2);
                                }
                            }
                        });
                    }
                };
                console.log('[wiki3-publish/federation] Returning plugin');
                return {
                    __esModule: true,
                    default: [plugin]
                };
            };
        }
        throw new Error(`[wiki3-publish] Unknown module: ${module}`);
    },
    sharedScope: null
};
// Progress and result for a publish. A plain overlay rather than a <dialog> or
// apputils.Notification: the federated apputils does not reliably expose either, and a
// publish that fails silently because its own UI was missing is the worst outcome.
function showPublishProgress(subject) {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.style.cssText =
        'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;' +
            'background:rgba(0,0,0,.45)';
    const panel = document.createElement('div');
    panel.style.cssText =
        'background:var(--jp-layout-color1,#fff);color:var(--jp-ui-font-color1,#111);border-radius:8px;' +
            'padding:20px 24px;width:min(32rem,calc(100vw - 2rem));box-shadow:0 10px 40px rgba(0,0,0,.3);' +
            'font:13px/1.6 system-ui,sans-serif';
    const title = document.createElement('h3');
    title.textContent = `Publishing ${subject}`;
    title.style.cssText = 'margin:0 0 12px;font-size:15px';
    // The engine reports what it is doing, so this line is the whole progress bar.
    const status = document.createElement('p');
    status.textContent = 'Starting…';
    status.style.cssText = 'margin:0 0 16px;opacity:.85';
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    panel.append(title, status, actions);
    overlay.append(panel);
    document.body.append(overlay);
    const close = () => overlay.remove();
    const addButton = (label, onClick, primary = false) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.className = primary ? 'jp-mod-accept' : '';
        button.style.cssText =
            'padding:5px 12px;border-radius:4px;border:1px solid var(--jp-border-color1,#ccc);' +
                'background:var(--jp-layout-color2,#eee);cursor:pointer;font:inherit';
        button.addEventListener('click', onClick);
        actions.append(button);
        return button;
    };
    const note = (text) => {
        const line = document.createElement('p');
        line.style.cssText = 'margin:0 0 10px';
        line.textContent = text;
        panel.insertBefore(line, actions);
        return line;
    };
    return {
        setStatus(text) {
            status.textContent = text;
        },
        done(result) {
            title.textContent = 'Published';
            status.textContent = '';
            note(`${result.workerName} → ${result.account}: ${result.files} file(s), ` +
                `${result.blobs} blob(s), ${result.uploaded} new upload(s).`);
            if (result.domainError)
                note(`Custom domain not attached: ${result.domainError}`);
            const href = result.url || result.workerUrl;
            const link = document.createElement('a');
            link.href = href || 'https://dash.cloudflare.com/?to=/:account/workers-and-pages';
            link.textContent = href || 'Open Workers & Pages';
            link.target = '_blank';
            link.rel = 'noopener';
            link.style.cssText = 'display:block;margin:0 0 14px;color:#176b4a;word-break:break-all';
            panel.insertBefore(link, actions);
            addButton('Close', close, true);
        },
        fail(message, needsSetup) {
            title.textContent = 'Publish failed';
            status.textContent = message;
            status.style.opacity = '1';
            if (needsSetup) {
                addButton('Open setup', () => window.open('/wiki3/setup', 'wiki3-setup'), true);
            }
            addButton(needsSetup ? 'Cancel' : 'Close', close, !needsSetup);
        },
    };
}
// Settings dialog
function showSettingsDialog(currentSettings, onSave) {
    const dialog = document.createElement('dialog');
    dialog.className = 'wiki3-dialog wiki3-settings-dialog';
    dialog.innerHTML = `
    <div class="wiki3-dialog-content">
      <h2 class="wiki3-dialog-title">Publish Settings</h2>
      
      <div class="wiki3-settings-form">
        <label class="wiki3-settings-label">
          Default Repository Owner (username/org):
          <input type="text" id="wiki3-settings-owner" class="wiki3-settings-input" 
                 placeholder="e.g., my-username" 
                 value="${currentSettings.defaultOwner || ''}" />
        </label>
        
        <label class="wiki3-settings-label">
          Default Repository Name:
          <input type="text" id="wiki3-settings-repo" class="wiki3-settings-input" 
                 placeholder="e.g., my-notebooks" 
                 value="${currentSettings.defaultRepo || ''}" />
        </label>
        
        ${currentSettings.lastUsedRepo ? `
          <p class="wiki3-settings-note">
            Last used: <strong>${currentSettings.lastUsedRepo}</strong>
          </p>
        ` : ''}
        
        <p class="wiki3-settings-note">
          These settings are stored in your browser's local storage.
        </p>
      </div>

      <div class="wiki3-dialog-buttons">
        <button type="button" id="wiki3-settings-save" class="wiki3-primary-button">Save</button>
        <button type="button" id="wiki3-settings-cancel" class="wiki3-secondary-button">Cancel</button>
      </div>
    </div>
  `;
    document.body.appendChild(dialog);
    const ownerInput = dialog.querySelector('#wiki3-settings-owner');
    const repoInput = dialog.querySelector('#wiki3-settings-repo');
    const saveBtn = dialog.querySelector('#wiki3-settings-save');
    const cancelBtn = dialog.querySelector('#wiki3-settings-cancel');
    saveBtn.addEventListener('click', () => {
        onSave({
            ...currentSettings,
            defaultOwner: ownerInput.value.trim() || undefined,
            defaultRepo: repoInput.value.trim() || undefined
        });
        dialog.close();
        dialog.remove();
    });
    cancelBtn.addEventListener('click', () => {
        dialog.close();
        dialog.remove();
    });
    dialog.addEventListener('cancel', () => {
        dialog.remove();
    });
    dialog.showModal();
}
// SVG icon for upload/publish
function getUploadIconSvg() {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/>
    <polyline points="16 6 12 2 8 6"/>
    <line x1="12" y1="2" x2="12" y2="15"/>
  </svg>`;
}
// Export container for module federation
export default container;
// Register the container in the global scope for JupyterLite
win._JUPYTERLAB = win._JUPYTERLAB || {};
win._JUPYTERLAB[scope] = container;
console.log('[wiki3-publish/federation] Module Federation container registered for scope:', scope);
//# sourceMappingURL=federation.js.map