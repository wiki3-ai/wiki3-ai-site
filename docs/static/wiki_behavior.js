(function() {
  const body = document.body;
  const status = document.getElementById('wiki-share-status');

  const applyTheme = (isDark) => {
    body.classList.toggle('jp-mod-dark', isDark);
    body.classList.toggle('jp-mod-light', !isDark);
    body.setAttribute('data-jp-theme-light', String(!isDark));
    body.setAttribute('data-jp-theme-name', isDark ? 'JupyterLab Dark' : 'JupyterLab Light');
  };
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  applyTheme(media.matches);
  if (media.addEventListener) {
    media.addEventListener('change', (event) => applyTheme(event.matches));
  } else if (media.addListener) {
    media.addListener((event) => applyTheme(event.matches));
  }

  const announce = (message) => {
    if (!status) {
      return;
    }
    status.textContent = message;
    window.setTimeout(() => { status.textContent = ''; }, 1500);
  };

  // ---- publishing ---------------------------------------------------------
  // The site publishes itself from the page it is served on: no editor, no second
  // window. `/site-files.json` is written by the build and lists exactly what a publish
  // ships -- the rendered pages and the notebooks they render, not the JupyterLite app
  // shell, which is identical for every visitor and most of the bytes.

  const ENGINE_URL = '/wiki3/engine.js?v=4';
  const FILE_LIST = '/site-files.json';

  let running = false;

  function panel(title) {
    const root = document.createElement('div');
    root.setAttribute('role', 'dialog');
    root.style.cssText =
      'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;' +
      'background:rgba(0,0,0,.45)';

    const box = document.createElement('div');
    box.style.cssText =
      'background:var(--jp-layout-color1,#fff);color:var(--jp-ui-font-color1,#111);' +
      'border-radius:8px;padding:20px 24px;width:min(34rem,calc(100vw - 2rem));' +
      'max-height:80vh;overflow:auto;box-shadow:0 10px 40px rgba(0,0,0,.3);' +
      'font:13px/1.6 system-ui,sans-serif';

    const heading = document.createElement('h3');
    heading.textContent = title;
    heading.style.cssText = 'margin:0 0 12px;font-size:15px';

    const line = document.createElement('p');
    line.textContent = 'Starting…';
    line.style.cssText = 'margin:0 0 16px;opacity:.85';

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';

    box.append(heading, line, actions);
    root.append(box);
    document.body.append(root);

    const button = (label, onClick, primary) => {
      const element = document.createElement('button');
      element.type = 'button';
      element.textContent = label;
      element.className = primary ? 'jp-mod-accept' : '';
      element.style.cssText =
        'padding:5px 12px;border-radius:4px;border:1px solid var(--jp-border-color1,#ccc);' +
        'background:var(--jp-layout-color2,#eee);cursor:pointer;font:inherit';
      element.addEventListener('click', onClick);
      actions.append(element);
      return element;
    };

    const note = (text) => {
      const element = document.createElement('p');
      element.style.cssText = 'margin:0 0 10px';
      element.textContent = text;
      box.insertBefore(element, actions);
      return element;
    };

    const link = (href, text) => {
      const element = document.createElement('a');
      element.href = href;
      element.textContent = text;
      element.target = '_blank';
      element.rel = 'noopener';
      element.style.cssText = 'display:block;margin:0 0 14px;color:#176b4a;word-break:break-all';
      box.insertBefore(element, actions);
      return element;
    };

    return {
      setStatus: (text) => { line.textContent = text; },
      close: () => root.remove(),
      done: (result) => {
        heading.textContent = 'Published';
        line.textContent = '';
        note(result.mode === 'site'
          ? `${result.files} page(s) live, ${result.uploaded} new blob(s).`
          : `${result.workerName} → ${result.account}: ${result.files} file(s), ` +
            `${result.blobs} blob(s), ${result.uploaded} new upload(s).`);
        if (result.domainError) {
          note(`Custom domain not attached: ${result.domainError}`);
        }
        const href = result.url || result.workerUrl;
        link(href || 'https://dash.cloudflare.com/?to=/:account/workers-and-pages',
             href || 'Open Workers & Pages');
        button('Close', () => root.remove(), true);
      },
      fail: (message, needsSetup) => {
        heading.textContent = 'Publish failed';
        line.textContent = message;
        line.style.opacity = '1';
        if (needsSetup) {
          link('/wiki3/setup', 'Open publisher setup ↗');
          button('Cancel', () => root.remove(), false);
        } else {
          button('Close', () => root.remove(), true);
        }
      },
    };
  }

  /**
   * The site as hashes, straight from the build's own list.
   *
   * Each entry carries the file's sha256, so nothing has to be read to know what the site
   * is made of: the tree can be named in a few kilobytes, and the publisher only fetches
   * the blobs the server says it does not have. That is what makes a republish cheap --
   * an unchanged site costs one request, not thirty megabytes.
   */
  function readTree(entries) {
    const tree = {};
    for (const entry of entries) {
      if (!entry || !/^[0-9a-f]{64}$/.test(entry.sha256 || '')) continue;
      tree[entry.path] = { sha256: entry.sha256, size: entry.size, type: entry.type };
    }

    // `/` has to answer, and the site's own index is the JupyterLite app, which this
    // publish does not ship. The wiki index is what the site shows at startup -- the same
    // bytes, so the same blob, so no extra upload.
    if (tree['/wiki/index.html']) {
      // Flagged as an alias so the publisher never tries to read `/index.html` from this
      // origin to satisfy it: that path is the app shell until something is published.
      tree['/index.html'] = { ...tree['/wiki/index.html'], alias: true };
    }
    return tree;
  }

  async function publish(trigger) {
    if (running) {
      return;
    }
    running = true;
    const label = trigger ? trigger.textContent : '';
    if (trigger) {
      trigger.disabled = true;
      trigger.textContent = 'publishing…';
    }

    const ui = panel('Publishing this site');
    try {
      const listResponse = await fetch(FILE_LIST, { cache: 'no-cache' });
      if (!listResponse.ok) {
        throw new Error(`${FILE_LIST} is missing, so there is no list of pages to publish.`);
      }
      const list = await listResponse.json();
      const entries = Array.isArray(list.files) ? list.files : [];
      if (!entries.length) {
        throw new Error('The site lists no pages to publish.');
      }

      const tree = readTree(entries);
      ui.setStatus(`${Object.keys(tree).length} page(s) listed.`);

      ui.setStatus('Loading the publish engine…');
      const engine = await import(ENGINE_URL);
      const result = await engine.publishSite({
        // The bytes are not read here. The engine asks the blob server what it is missing
        // and only then calls `loadFile`, once per blob that has to be sent.
        files: [],
        options: {
          // Publish to this site, not to a copy: the pages become blobs and one pointer
          // names the live tree. Nothing is deployed, so it is live immediately.
          target: 'site',
          tree,
          // A published copy is the pages, not the app. Send anything else back here, so
          // its "edit" and "lab" links still work.
          fallback: location.origin,
          loadFile: async (path) => {
            const response = await fetch(path, { cache: 'no-cache' });
            return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
          },
        },
        onStatus: (text) => ui.setStatus(text),
        onLog: (text) => console.log('[wiki3 publish]', text),
      });
      console.log('[wiki3 publish]', result.url, 'cid', result.cid || '(none)');
      ui.done(result);
      announce('Published.');
    } catch (error) {
      const message = String((error && error.message) || error);
      console.error('[wiki3 publish]', error);
      ui.fail(message, /client|oauth/i.test(message));
    } finally {
      running = false;
      if (trigger) {
        trigger.disabled = false;
        trigger.textContent = label;
      }
    }
  }

  body.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-publish]');
    if (!trigger) {
      return;
    }
    event.preventDefault();
    publish(trigger);
  });
})();
