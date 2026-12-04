/**
 * Git commands for the file you are looking at.
 *
 * These are menu/palette commands on the current notebook, not a notebook toolbar
 * button: version control is about the file, and the file browser and editor already
 * belong to it. The repository holds what you have committed in this browser.
 */
import { commitFile, committedText, history, repoStats } from './git';
// ---- dialogs ---------------------------------------------------------------
// Plain overlays rather than <dialog>/apputils: the federated apputils does not
// reliably expose showDialog or Notification, and a command that silently does nothing
// is worse than an unstyled box.
function overlay(title) {
    const root = document.createElement('div');
    root.setAttribute('role', 'dialog');
    root.style.cssText =
        'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;' +
            'background:rgba(0,0,0,.45)';
    const box = document.createElement('div');
    box.style.cssText =
        'background:var(--jp-layout-color1,#fff);color:var(--jp-ui-font-color1,#111);border-radius:8px;' +
            'padding:20px 24px;width:min(34rem,calc(100vw - 2rem));max-height:80vh;overflow:auto;' +
            'box-shadow:0 10px 40px rgba(0,0,0,.3);font:13px/1.6 system-ui,sans-serif';
    const heading = document.createElement('h3');
    heading.textContent = title;
    heading.style.cssText = 'margin:0 0 12px;font-size:15px';
    const body = document.createElement('div');
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:16px';
    box.append(heading, body, actions);
    root.append(box);
    document.body.append(root);
    return { root, body, actions, close: () => root.remove() };
}
function button(parent, label, onClick, primary = false) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.className = primary ? 'jp-mod-accept' : '';
    element.style.cssText =
        'padding:5px 12px;border-radius:4px;border:1px solid var(--jp-border-color1,#ccc);' +
            'background:var(--jp-layout-color2,#eee);cursor:pointer;font:inherit';
    element.addEventListener('click', onClick);
    parent.append(element);
    return element;
}
function say(title, message) {
    const ui = overlay(title);
    const line = document.createElement('p');
    line.textContent = message;
    line.style.cssText = 'margin:0';
    ui.body.append(line);
    button(ui.actions, 'Close', ui.close, true);
}
function ask(title, message, initial = '') {
    const ui = overlay(title);
    const line = document.createElement('p');
    line.textContent = message;
    line.style.cssText = 'margin:0 0 8px';
    const input = document.createElement('input');
    input.value = initial;
    input.style.cssText =
        'width:100%;padding:6px 8px;border:1px solid var(--jp-border-color1,#ccc);border-radius:4px;font:inherit';
    ui.body.append(line, input);
    input.focus();
    input.select();
    return new Promise((resolve) => {
        const finish = (value) => {
            ui.close();
            resolve(value);
        };
        button(ui.actions, 'Cancel', () => finish(null));
        button(ui.actions, 'OK', () => finish(input.value.trim() || null), true);
        input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter')
                finish(input.value.trim() || null);
            if (event.key === 'Escape')
                finish(null);
        });
    });
}
function confirm(title, message, okLabel) {
    const ui = overlay(title);
    const line = document.createElement('p');
    line.textContent = message;
    line.style.cssText = 'margin:0';
    ui.body.append(line);
    return new Promise((resolve) => {
        const finish = (value) => {
            ui.close();
            resolve(value);
        };
        button(ui.actions, 'Cancel', () => finish(false));
        button(ui.actions, okLabel, () => finish(true), true);
    });
}
// ---- file access -----------------------------------------------------------
const isNotebook = (path) => /\.ipynb$/i.test(path);
/** The current text of a file, as the contents API stores it. */
async function readFile(contents, path) {
    const model = await contents.get(path, { content: true, format: 'text' }).catch(() => null);
    if (!model)
        return null;
    const content = model.content;
    if (typeof content === 'string')
        return content;
    return content ? JSON.stringify(content) : null;
}
/** Put text back, keeping notebooks as notebooks rather than plain files. */
async function writeFile(contents, path, text) {
    await contents.save(path, isNotebook(path)
        ? { type: 'notebook', format: 'json', content: JSON.parse(text) }
        : { type: 'file', format: 'text', content: text });
}
const when = (iso) => {
    const date = new Date(iso);
    return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
};
export function registerGitCommands(app, tracker, palette) {
    const contents = app.serviceManager.contents;
    const current = () => tracker.currentWidget;
    const currentPath = () => current()?.context?.path || null;
    const COMMIT = 'wiki3-git:commit';
    const REVERT = 'wiki3-git:revert';
    const HISTORY = 'wiki3-git:history';
    app.commands.addCommand(COMMIT, {
        label: 'Commit this file…',
        caption: 'Record the current contents of this file in the local repository',
        isEnabled: () => !!currentPath(),
        execute: async () => {
            const path = currentPath();
            if (!path)
                return;
            const text = await readFile(contents, path);
            if (text === null)
                return say('Commit failed', `${path} could not be read.`);
            const stats = await repoStats().catch(() => ({ commits: 0, objects: 0, restored: 0 }));
            const message = await ask('Commit', `Message for ${path}`, `Update ${path}`);
            if (!message)
                return;
            try {
                const result = await commitFile({ path, text }, { message });
                say('Committed', `${result.short} — ${result.message}\n` +
                    (result.changed.length
                        ? `Recorded ${result.changed.join(', ')}.`
                        : 'Nothing had changed since the previous commit.') +
                    (stats.commits === 0 ? '\nThis is the first commit in this browser.' : ''));
            }
            catch (error) {
                say('Commit failed', String(error?.message || error));
            }
        },
    });
    app.commands.addCommand(REVERT, {
        label: 'Revert this file…',
        caption: 'Replace this file with the contents it had at the last commit',
        isEnabled: () => !!currentPath(),
        execute: async () => {
            const path = currentPath();
            if (!path)
                return;
            const panel = current();
            const committed = await committedText(path).catch(() => null);
            if (committed === null) {
                return say('Nothing to revert to', `${path} has not been committed in this browser yet.`);
            }
            const ok = await confirm('Revert', `Replace ${path} with the last committed version? Unsaved edits in this file are lost.`, 'Revert');
            if (!ok)
                return;
            try {
                await writeFile(contents, path, committed);
                // Reload the open document so the editor shows what is now on disk.
                await panel?.context?.revert?.();
                say('Reverted', `${path} now matches its last commit.`);
            }
            catch (error) {
                say('Revert failed', String(error?.message || error));
            }
        },
    });
    app.commands.addCommand(HISTORY, {
        label: 'History of this file…',
        caption: 'Commits that changed this file, newest first',
        isEnabled: () => !!currentPath(),
        execute: async () => {
            const path = currentPath();
            if (!path)
                return;
            const commits = await history(path).catch(() => []);
            const touched = commits.filter((commit) => commit.touched);
            const ui = overlay(`History — ${path}`);
            if (!commits.length) {
                const empty = document.createElement('p');
                empty.textContent = 'No commits in this browser yet. Use Commit this file.';
                empty.style.cssText = 'margin:0';
                ui.body.append(empty);
            }
            else {
                const list = document.createElement('div');
                for (const commit of touched.length ? touched : commits) {
                    const row = document.createElement('div');
                    row.style.cssText = 'padding:6px 0;border-top:1px solid var(--jp-border-color3,#eee)';
                    const head = document.createElement('div');
                    head.style.cssText = 'display:flex;gap:8px;align-items:baseline';
                    const oid = document.createElement('code');
                    oid.textContent = commit.short;
                    const message = document.createElement('span');
                    message.textContent = commit.message;
                    message.style.cssText = 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
                    const at = document.createElement('span');
                    at.textContent = when(commit.at);
                    at.style.cssText = 'opacity:.6;font-size:12px;white-space:nowrap';
                    head.append(oid, message, at);
                    row.append(head);
                    list.append(row);
                }
                ui.body.append(list);
                const note = document.createElement('p');
                note.textContent = touched.length
                    ? `${touched.length} commit(s) changed this file.`
                    : 'No commit has changed this file yet.';
                note.style.cssText = 'margin:12px 0 0;opacity:.7';
                ui.body.append(note);
            }
            button(ui.actions, 'Close', ui.close, true);
        },
    });
    for (const command of [COMMIT, REVERT, HISTORY]) {
        palette?.addItem({ command, category: 'Git' });
        app.contextMenu.addItem({ command, selector: '.jp-Notebook', rank: 90 });
    }
    try {
        app.mainMenu?.fileMenu?.addGroup([{ command: COMMIT }, { command: REVERT }, { command: HISTORY }], 41);
    }
    catch (error) {
        console.log('[wiki3-git] Could not add to File menu:', error);
    }
}
//# sourceMappingURL=git-commands.js.map