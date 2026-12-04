"use strict";
(() => {
  // lib/git.js
  var GIT_URL = "https://esm.sh/isomorphic-git@1.45.0";
  var OPFS_DIR = "wiki3-git";
  var DIR = "/repo";
  var BRANCH = "main";
  var DEFAULT_AUTHOR = { name: "wiki3", email: "noreply@wiki3.ai" };
  var fsError = (code, path) => Object.assign(new Error(`${code}: ${path}`), { code, path, errno: -2 });
  var MemoryFS = class {
    constructor() {
      this.files = /* @__PURE__ */ new Map();
      this.dirs = /* @__PURE__ */ new Set(["/"]);
    }
    normalise(path) {
      return "/" + String(path).split("/").filter((part) => part && part !== ".").join("/");
    }
    parentOf(path) {
      const index = path.lastIndexOf("/");
      return index <= 0 ? "/" : path.slice(0, index);
    }
    ensureDir(path) {
      let current = "";
      for (const part of path.split("/").filter(Boolean)) {
        current += "/" + part;
        this.dirs.add(current);
      }
    }
    entry(path) {
      const normalised = this.normalise(path);
      const common = { mtimeMs: Date.now(), ctimeMs: Date.now(), uid: 1, gid: 1, dev: 1 };
      if (this.dirs.has(normalised)) {
        return {
          ...common,
          type: "dir",
          mode: 16877,
          size: 0,
          ino: 1,
          isDirectory: () => true,
          isFile: () => false,
          isSymbolicLink: () => false
        };
      }
      const data = this.files.get(normalised);
      if (!data)
        throw fsError("ENOENT", normalised);
      return {
        ...common,
        type: "file",
        mode: 33188,
        size: data.length,
        ino: 2,
        isDirectory: () => false,
        isFile: () => true,
        isSymbolicLink: () => false
      };
    }
    async readFile(path, options = {}) {
      const normalised = this.normalise(path);
      const data = this.files.get(normalised);
      if (!data)
        throw fsError("ENOENT", normalised);
      const encoding = typeof options === "string" ? options : options?.encoding;
      if (encoding === "utf8" || encoding === "utf-8")
        return new TextDecoder().decode(data);
      return data;
    }
    async writeFile(path, data) {
      const normalised = this.normalise(path);
      this.ensureDir(this.parentOf(normalised));
      this.files.set(normalised, typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data));
    }
    async unlink(path) {
      const normalised = this.normalise(path);
      if (!this.files.delete(normalised))
        throw fsError("ENOENT", normalised);
    }
    async readdir(path) {
      const normalised = this.normalise(path);
      if (!this.dirs.has(normalised))
        throw fsError("ENOENT", normalised);
      const prefix = normalised === "/" ? "/" : normalised + "/";
      const names = /* @__PURE__ */ new Set();
      for (const full of [...this.files.keys(), ...this.dirs]) {
        if (full === normalised || !full.startsWith(prefix))
          continue;
        names.add(full.slice(prefix.length).split("/")[0]);
      }
      return [...names].sort();
    }
    async mkdir(path) {
      const normalised = this.normalise(path);
      if (this.dirs.has(normalised) || this.files.has(normalised))
        throw fsError("EEXIST", normalised);
      this.ensureDir(normalised);
    }
    async rmdir(path) {
      const normalised = this.normalise(path);
      const prefix = normalised === "/" ? "/" : normalised + "/";
      for (const full of [...this.files.keys(), ...this.dirs]) {
        if (full !== normalised && full.startsWith(prefix))
          throw fsError("ENOTEMPTY", normalised);
      }
      this.dirs.delete(normalised);
    }
    async stat(path) {
      return this.entry(path);
    }
    async lstat(path) {
      return this.entry(path);
    }
    async readlink(path) {
      throw fsError("EINVAL", this.normalise(path));
    }
    async symlink(_target, path) {
      throw fsError("EPERM", this.normalise(path));
    }
    async chmod() {
    }
    async rename(from, to) {
      const source = this.normalise(from);
      const target = this.normalise(to);
      const data = this.files.get(source);
      if (!data)
        throw fsError("ENOENT", source);
      this.files.delete(source);
      this.ensureDir(this.parentOf(target));
      this.files.set(target, data);
    }
  };
  var walk = async (fs, path, prefix = "") => {
    const entries = await fs.readdir(path).catch(() => []);
    const found = [];
    for (const entry of entries) {
      const full = `${path}/${entry}`;
      const stat = await fs.stat(full).catch(() => null);
      if (!stat)
        continue;
      if (stat.isDirectory())
        found.push(...await walk(fs, full, `${prefix}${entry}/`));
      else
        found.push(`${prefix}${entry}`);
    }
    return found;
  };
  var rootPromise = null;
  function opfsRoot() {
    if (!rootPromise) {
      rootPromise = (async () => {
        try {
          if (!navigator.storage?.getDirectory)
            return null;
          const root = await navigator.storage.getDirectory();
          return await root.getDirectoryHandle(OPFS_DIR, { create: true });
        } catch {
          return null;
        }
      })();
    }
    return rootPromise;
  }
  var flatten = (path) => path.replace(/^\/+/, "").replace(/\//g, "__");
  var unflatten = (name) => name.replace(/__/g, "/");
  async function persist(fs) {
    const dir = await opfsRoot();
    if (!dir)
      return 0;
    const paths = await walk(fs, `${DIR}/.git`);
    for (const relative of paths) {
      const bytes = await fs.readFile(`${DIR}/.git/${relative}`).catch(() => null);
      if (!bytes)
        continue;
      const handle = await dir.getFileHandle(flatten(relative), { create: true });
      const stream = await handle.createWritable();
      await stream.write(bytes);
      await stream.close();
    }
    return paths.length;
  }
  async function hydrate(fs) {
    const dir = await opfsRoot();
    if (!dir)
      return 0;
    let restored = 0;
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind !== "file")
        continue;
      const file = await handle.getFile();
      await fs.writeFile(`${DIR}/.git/${unflatten(name)}`, new Uint8Array(await file.arrayBuffer()));
      restored++;
    }
    return restored;
  }
  var repoPromise = null;
  async function loadGit() {
    const module = await import(
      /* @vite-ignore */
      GIT_URL
    );
    const git = module.default || module;
    if (typeof git?.init !== "function")
      throw new Error("could not load isomorphic-git");
    return git;
  }
  function getRepo() {
    if (!repoPromise) {
      repoPromise = (async () => {
        const git = await loadGit();
        const fs = new MemoryFS();
        const restored = await hydrate(fs).catch(() => 0);
        return { git, fs, restored };
      })().catch((error) => {
        repoPromise = null;
        throw error;
      });
    }
    return repoPromise;
  }
  var mkdirp = async (fs, path) => {
    let current = "";
    for (const part of path.split("/").filter(Boolean)) {
      current += "/" + part;
      await fs.mkdir(current).catch(() => void 0);
    }
  };
  async function commitFile(file, { message, author = DEFAULT_AUTHOR } = {}) {
    const { git, fs } = await getRepo();
    await mkdirp(fs, DIR);
    const abs = `${DIR}/${file.path}`;
    await mkdirp(fs, abs.slice(0, abs.lastIndexOf("/")));
    const current = await fs.readFile(abs, { encoding: "utf8" }).catch(() => null);
    const unchanged = typeof current === "string" && current === file.text;
    if (!unchanged)
      await fs.writeFile(abs, new TextEncoder().encode(file.text));
    await git.init({ fs, dir: DIR, defaultBranch: BRANCH }).catch(() => void 0);
    const matrix = await git.statusMatrix({ fs, dir: DIR });
    const changed = [];
    for (const [path, head, workdir] of matrix) {
      if (path !== file.path)
        continue;
      if (workdir === 0)
        await git.remove({ fs, dir: DIR, filepath: path });
      else if (head !== workdir)
        await git.add({ fs, dir: DIR, filepath: path });
      changed.push(`${head === 0 ? "+" : "~"}${path}`);
    }
    const oid = await git.commit({
      fs,
      dir: DIR,
      message: message?.trim() || `Update ${file.path}`,
      author
    });
    await persist(fs);
    return {
      oid,
      short: oid.slice(0, 7),
      message: message?.trim() || `Update ${file.path}`,
      at: (/* @__PURE__ */ new Date()).toISOString(),
      changed,
      unchanged: unchanged ? 1 : 0
    };
  }
  async function history(path, depth = 20) {
    const { git, fs } = await getRepo();
    const log = await git.log({ fs, dir: DIR, depth }).catch(() => []);
    const commits = [];
    for (const entry of log) {
      const message = String(entry.commit.message || "").trim();
      commits.push({
        oid: entry.oid,
        short: entry.oid.slice(0, 7),
        message: message.split("\n")[0],
        at: new Date(Number(entry.commit.author.timestamp) * 1e3).toISOString()
      });
    }
    if (!path)
      return commits;
    let previous = null;
    for (const commit of commits) {
      const blob = await git.readBlob({ fs, dir: DIR, oid: commit.oid, filepath: path }).catch(() => null);
      const text = blob ? new TextDecoder().decode(blob.blob) : null;
      commit.touched = text !== previous;
      previous = text;
    }
    return commits;
  }
  async function committedText(path) {
    const { git, fs } = await getRepo();
    const blob = await git.readBlob({ fs, dir: DIR, oid: "HEAD", filepath: path }).catch(() => null);
    if (!blob)
      return null;
    return new TextDecoder().decode(blob.blob);
  }
  async function repoStats() {
    const { git, fs, restored } = await getRepo();
    const log = await git.log({ fs, dir: DIR, depth: 1e3 }).catch(() => []);
    const objects = (await walk(fs, `${DIR}/.git/objects`).catch(() => [])).length;
    return { commits: log.length, objects, restored };
  }

  // lib/git-commands.js
  function overlay(title) {
    const root = document.createElement("div");
    root.setAttribute("role", "dialog");
    root.style.cssText = "position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45)";
    const box = document.createElement("div");
    box.style.cssText = "background:var(--jp-layout-color1,#fff);color:var(--jp-ui-font-color1,#111);border-radius:8px;padding:20px 24px;width:min(34rem,calc(100vw - 2rem));max-height:80vh;overflow:auto;box-shadow:0 10px 40px rgba(0,0,0,.3);font:13px/1.6 system-ui,sans-serif";
    const heading = document.createElement("h3");
    heading.textContent = title;
    heading.style.cssText = "margin:0 0 12px;font-size:15px";
    const body = document.createElement("div");
    const actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end;margin-top:16px";
    box.append(heading, body, actions);
    root.append(box);
    document.body.append(root);
    return { root, body, actions, close: () => root.remove() };
  }
  function button(parent, label, onClick, primary = false) {
    const element = document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.className = primary ? "jp-mod-accept" : "";
    element.style.cssText = "padding:5px 12px;border-radius:4px;border:1px solid var(--jp-border-color1,#ccc);background:var(--jp-layout-color2,#eee);cursor:pointer;font:inherit";
    element.addEventListener("click", onClick);
    parent.append(element);
    return element;
  }
  function say(title, message) {
    const ui = overlay(title);
    const line = document.createElement("p");
    line.textContent = message;
    line.style.cssText = "margin:0";
    ui.body.append(line);
    button(ui.actions, "Close", ui.close, true);
  }
  function ask(title, message, initial = "") {
    const ui = overlay(title);
    const line = document.createElement("p");
    line.textContent = message;
    line.style.cssText = "margin:0 0 8px";
    const input = document.createElement("input");
    input.value = initial;
    input.style.cssText = "width:100%;padding:6px 8px;border:1px solid var(--jp-border-color1,#ccc);border-radius:4px;font:inherit";
    ui.body.append(line, input);
    input.focus();
    input.select();
    return new Promise((resolve) => {
      const finish = (value) => {
        ui.close();
        resolve(value);
      };
      button(ui.actions, "Cancel", () => finish(null));
      button(ui.actions, "OK", () => finish(input.value.trim() || null), true);
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter")
          finish(input.value.trim() || null);
        if (event.key === "Escape")
          finish(null);
      });
    });
  }
  function confirm(title, message, okLabel) {
    const ui = overlay(title);
    const line = document.createElement("p");
    line.textContent = message;
    line.style.cssText = "margin:0";
    ui.body.append(line);
    return new Promise((resolve) => {
      const finish = (value) => {
        ui.close();
        resolve(value);
      };
      button(ui.actions, "Cancel", () => finish(false));
      button(ui.actions, okLabel, () => finish(true), true);
    });
  }
  var isNotebook = (path) => /\.ipynb$/i.test(path);
  async function readFile(contents, path) {
    const model = await contents.get(path, { content: true, format: "text" }).catch(() => null);
    if (!model)
      return null;
    const content = model.content;
    if (typeof content === "string")
      return content;
    return content ? JSON.stringify(content) : null;
  }
  async function writeFile(contents, path, text) {
    await contents.save(path, isNotebook(path) ? { type: "notebook", format: "json", content: JSON.parse(text) } : { type: "file", format: "text", content: text });
  }
  var when = (iso) => {
    const date = new Date(iso);
    return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  };
  function registerGitCommands(app, tracker, palette) {
    const contents = app.serviceManager.contents;
    const current = () => tracker.currentWidget;
    const currentPath = () => current()?.context?.path || null;
    const COMMIT = "wiki3-git:commit";
    const REVERT = "wiki3-git:revert";
    const HISTORY = "wiki3-git:history";
    app.commands.addCommand(COMMIT, {
      label: "Commit this file\u2026",
      caption: "Record the current contents of this file in the local repository",
      isEnabled: () => !!currentPath(),
      execute: async () => {
        const path = currentPath();
        if (!path)
          return;
        const text = await readFile(contents, path);
        if (text === null)
          return say("Commit failed", `${path} could not be read.`);
        const stats = await repoStats().catch(() => ({ commits: 0, objects: 0, restored: 0 }));
        const message = await ask("Commit", `Message for ${path}`, `Update ${path}`);
        if (!message)
          return;
        try {
          const result = await commitFile({ path, text }, { message });
          say("Committed", `${result.short} \u2014 ${result.message}
` + (result.changed.length ? `Recorded ${result.changed.join(", ")}.` : "Nothing had changed since the previous commit.") + (stats.commits === 0 ? "\nThis is the first commit in this browser." : ""));
        } catch (error) {
          say("Commit failed", String(error?.message || error));
        }
      }
    });
    app.commands.addCommand(REVERT, {
      label: "Revert this file\u2026",
      caption: "Replace this file with the contents it had at the last commit",
      isEnabled: () => !!currentPath(),
      execute: async () => {
        const path = currentPath();
        if (!path)
          return;
        const panel = current();
        const committed = await committedText(path).catch(() => null);
        if (committed === null) {
          return say("Nothing to revert to", `${path} has not been committed in this browser yet.`);
        }
        const ok = await confirm("Revert", `Replace ${path} with the last committed version? Unsaved edits in this file are lost.`, "Revert");
        if (!ok)
          return;
        try {
          await writeFile(contents, path, committed);
          await panel?.context?.revert?.();
          say("Reverted", `${path} now matches its last commit.`);
        } catch (error) {
          say("Revert failed", String(error?.message || error));
        }
      }
    });
    app.commands.addCommand(HISTORY, {
      label: "History of this file\u2026",
      caption: "Commits that changed this file, newest first",
      isEnabled: () => !!currentPath(),
      execute: async () => {
        const path = currentPath();
        if (!path)
          return;
        const commits = await history(path).catch(() => []);
        const touched = commits.filter((commit) => commit.touched);
        const ui = overlay(`History \u2014 ${path}`);
        if (!commits.length) {
          const empty = document.createElement("p");
          empty.textContent = "No commits in this browser yet. Use Commit this file.";
          empty.style.cssText = "margin:0";
          ui.body.append(empty);
        } else {
          const list = document.createElement("div");
          for (const commit of touched.length ? touched : commits) {
            const row = document.createElement("div");
            row.style.cssText = "padding:6px 0;border-top:1px solid var(--jp-border-color3,#eee)";
            const head = document.createElement("div");
            head.style.cssText = "display:flex;gap:8px;align-items:baseline";
            const oid = document.createElement("code");
            oid.textContent = commit.short;
            const message = document.createElement("span");
            message.textContent = commit.message;
            message.style.cssText = "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
            const at = document.createElement("span");
            at.textContent = when(commit.at);
            at.style.cssText = "opacity:.6;font-size:12px;white-space:nowrap";
            head.append(oid, message, at);
            row.append(head);
            list.append(row);
          }
          ui.body.append(list);
          const note = document.createElement("p");
          note.textContent = touched.length ? `${touched.length} commit(s) changed this file.` : "No commit has changed this file yet.";
          note.style.cssText = "margin:12px 0 0;opacity:.7";
          ui.body.append(note);
        }
        button(ui.actions, "Close", ui.close, true);
      }
    });
    for (const command of [COMMIT, REVERT, HISTORY]) {
      palette?.addItem({ command, category: "Git" });
      app.contextMenu.addItem({ command, selector: ".jp-Notebook", rank: 90 });
    }
    try {
      app.mainMenu?.fileMenu?.addGroup([{ command: COMMIT }, { command: REVERT }, { command: HISTORY }], 41);
    } catch (error) {
      console.log("[wiki3-git] Could not add to File menu:", error);
    }
  }

  // lib/federation.js
  var win = window;
  console.log("[wiki3-extension/federation] Setting up Module Federation container");
  var scope = "@wiki3-ai/jupyterlab-publish";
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
    if (typeof factory !== "function") {
      throw new Error(`[wiki3-extension] Module ${pkg} has no factory function`);
    }
    let result = factory();
    if (result && typeof result.then === "function")
      result = await result;
    if (typeof result === "function")
      result = result();
    console.log(`[wiki3-extension] Loaded ${pkg}`);
    return result;
  }
  var container = {
    init: (sharedScope) => {
      console.log("[wiki3-extension/federation] init() called");
      if (!win._JUPYTERLAB)
        win._JUPYTERLAB = {};
      container.sharedScope = sharedScope;
      return Promise.resolve();
    },
    get: async (module) => {
      console.log(`[wiki3-extension/federation] get() called for module: ${module}`);
      if (module === "./extension") {
        return async () => {
          const notebookModule = await importShared("@jupyterlab/notebook");
          const apputils = await importShared("@jupyterlab/apputils").catch(() => null);
          const { INotebookTracker } = notebookModule;
          const ICommandPalette = apputils?.ICommandPalette;
          const plugin = {
            id: "@wiki3-ai/jupyterlab-publish:plugin",
            description: "Git commands for the files in this notebook drive",
            autoStart: true,
            requires: ICommandPalette ? [INotebookTracker, ICommandPalette] : [INotebookTracker],
            activate: (app, tracker, palette) => {
              console.log("[wiki3-extension] Extension activated");
              registerGitCommands(app, tracker, palette);
              console.log("[wiki3-extension] Git commands registered");
            }
          };
          return {
            __esModule: true,
            default: [plugin]
          };
        };
      }
      throw new Error(`[wiki3-extension] Unknown module: ${module}`);
    },
    sharedScope: null
  };
  var federation_default = container;
  win._JUPYTERLAB = win._JUPYTERLAB || {};
  win._JUPYTERLAB[scope] = container;
  console.log("[wiki3-extension/federation] Module Federation container registered for scope:", scope);
})();
