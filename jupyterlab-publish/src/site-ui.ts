/**
 * What the site looks like inside JupyterLab.
 *
 * The rule for this file: it draws nothing of its own. JupyterLab already has a place for
 * "what is the state of this thing" (the status bar), for "something happened" (the
 * notification centre), for "answer me" (a dialog) and for "show me a page" (a dialog with
 * a body). Using those is what makes publishing feel like part of the app rather than a
 * web page that has landed on top of it.
 *
 * The services come in as arguments because a federated extension must take them from the
 * shared scope rather than bundle a second copy of apputils: two copies would mean two
 * token identities, and a dialog opened against the wrong one simply never appears.
 */

export type SitePhase = 'ready' | 'pending' | 'working' | 'failed' | 'signed-out';

export interface SiteState {
  phase: SitePhase;
  /** The one line in the status bar. */
  label: string;
  /** The tooltip: what was published, when, and anything that went wrong. */
  detail: string;
}

export interface NoticeAction {
  label: string;
  run: () => void;
}

export interface PreviewPage {
  path: string;
  html: string;
}

export interface SiteUi {
  /** Update the status bar. Partial updates keep whatever was there. */
  set(patch: Partial<SiteState>): void;
  /** Say something in the notification centre. Never blocks. */
  notify(level: 'info' | 'success' | 'warning' | 'error', message: string, actions?: NoticeAction[]): void;
  /** A question that needs an answer. Resolves false when dismissed. */
  ask(options: { title: string; body: string; accept: string; reject?: string }): Promise<boolean>;
  /**
   * Something to read, with an optional link, and optional follow-up buttons. `say`
   * resolves after the dialog closes; a clicked action runs once it has.
   */
  say(options: {
    title: string;
    body: string;
    link?: { href: string; text: string };
    actions?: NoticeAction[];
  }): Promise<void>;
  /** One line of text from the person. Resolves null when they cancel. */
  askText(options: {
    title: string;
    body: string;
    placeholder?: string;
    accept?: string;
  }): Promise<string | null>;
  /** Look at rendered pages without publishing anything. */
  preview(options: { title: string; pages: PreviewPage[] }): void;
}

interface Services {
  app: any;
  apputils: any;
  Widget: any;
  /** The status bar service, injected as a token rather than found on the app object. */
  statusBar?: any;
  /** What a click on the status bar item does. */
  onClick: () => void;
}

const STATUS_CSS = `
.wiki3-SiteStatus{cursor:pointer;user-select:none}
.wiki3-SiteStatus-dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;
 background:var(--jp-success-color1,#2e7d32);vertical-align:middle}
.wiki3-SiteStatus[data-phase="pending"] .wiki3-SiteStatus-dot{background:var(--jp-warn-color1,#e0a000)}
.wiki3-SiteStatus[data-phase="working"] .wiki3-SiteStatus-dot{background:var(--jp-brand-color1,#1976d2);
 animation:wiki3-pulse 1.1s ease-in-out infinite}
.wiki3-SiteStatus[data-phase="failed"] .wiki3-SiteStatus-dot{background:var(--jp-error-color1,#c62828)}
.wiki3-SiteStatus[data-phase="signed-out"] .wiki3-SiteStatus-dot{background:var(--jp-layout-color4,#999)}
@keyframes wiki3-pulse{0%,100%{opacity:1}50%{opacity:.25}}
`;

function injectCss(): void {
  if (document.getElementById('wiki3-site-status-style')) return;
  const style = document.createElement('style');
  style.id = 'wiki3-site-status-style';
  style.textContent = STATUS_CSS;
  document.head.append(style);
}

/**
 * The status bar item.
 *
 * A plain node in a Widget, built with JupyterLab's own status bar classes so it inherits
 * the theme instead of arguing with it. `registerStatusItem` puts it in the bar properly;
 * the DOM fallback exists because a bootstrapped JupyterLite can finish building the bar
 * after this extension activates.
 */
function statusItem(services: Services): { node: HTMLElement; set(patch: Partial<SiteState>): void } {
  injectCss();

  const node = document.createElement('div');
  node.className = 'lm-Widget jp-StatusBar-Item wiki3-SiteStatus';
  node.dataset.phase = 'signed-out';
  node.title = 'Site publishing';
  node.setAttribute('role', 'button');
  node.tabIndex = 0;

  const group = document.createElement('div');
  group.className = 'jp-StatusBar-GroupItem';
  const dot = document.createElement('span');
  dot.className = 'wiki3-SiteStatus-dot';
  const label = document.createElement('span');
  label.className = 'jp-StatusBar-TextItem wiki3-SiteStatus-label';
  label.textContent = 'Site';
  group.append(dot, label);
  node.append(group);

  const { app, Widget, statusBar } = services;
  const bar = statusBar || app?.statusBar;
  try {
    if (!bar?.registerStatusItem) throw new Error('no status bar service');
    bar.registerStatusItem('wiki3:site:status', { item: new Widget({ node }), align: 'right' });
  } catch {
    // A JupyterLite app builds its status bar from groups (`jp-StatusBar-Left`, `-Right`)
    // rather than through the service, so the last resort is to join one of them.
    const host =
      document.querySelector('#jp-main-statusbar .jp-StatusBar-Right') ||
      document.querySelector('#jp-main-statusbar .jp-StatusBar-Left') ||
      document.querySelector('#jp-main-statusbar');
    (host || document.body).append(node);
  }

  const run = (event: Event) => {
    event.preventDefault();
    services.onClick();
  };
  node.addEventListener('click', run);
  node.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') run(event);
  });

  return {
    node,
    set(patch) {
      if (patch.phase) node.dataset.phase = patch.phase;
      if (patch.label !== undefined) label.textContent = patch.label;
      if (patch.detail !== undefined) node.title = patch.detail;
    },
  };
}

/**
 * The last resort when apputils has no `showDialog`.
 *
 * Kept deliberately tiny and themed with JupyterLab's variables: it is a fallback, not a
 * second design.
 */
function fallbackDialog(options: {
  title: string;
  body: string;
  link?: { href: string; text: string };
  actions?: NoticeAction[];
}): Promise<void> {
  return new Promise((resolve) => {
    const root = document.createElement('div');
    root.style.cssText =
      'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.4)';
    const box = document.createElement('div');
    box.className = 'jp-Dialog-content';
    box.style.cssText = 'max-width:36rem;padding:20px 24px;border-radius:6px;background:var(--jp-layout-color1,#fff)';
    const heading = document.createElement('h3');
    heading.textContent = options.title;
    heading.style.cssText = 'margin:0 0 10px;font-size:15px';
    const body = document.createElement('p');
    body.textContent = options.body;
    body.style.cssText = 'margin:0 0 12px;white-space:pre-wrap';
    box.append(heading, body);
    if (options.link) {
      const link = document.createElement('a');
      link.href = options.link.href;
      link.textContent = options.link.text;
      link.target = '_blank';
      link.rel = 'noopener';
      link.style.cssText = 'display:block;margin:0 0 12px';
      box.append(link);
    }
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'jp-Dialog-button jp-mod-accept jp-mod-styled';
    close.textContent = 'Close';
    close.onclick = () => {
      root.remove();
      resolve();
    };
    row.append(close);
    box.append(row);
    root.append(box);
    document.body.append(root);
    close.focus();
  });
}

export function createSiteUi(services: Services): SiteUi {
  const { apputils, Widget } = services;
  const item = statusItem(services);
  const Dialog = apputils?.Dialog;
  const showDialog = apputils?.showDialog;
  const Notification = apputils?.Notification;

  const notify: SiteUi['notify'] = (level, message, actions) => {
    const options = actions?.length
      ? {
          autoClose: level === 'success' ? 8000 : false,
          actions: actions.map((action) => ({ label: action.label, callback: () => action.run() })),
        }
      : { autoClose: level === 'success' ? 6000 : false };
    try {
      if (!Notification) throw new Error('no notifications');
      const emit =
        level === 'error'
          ? Notification.error
          : level === 'warning'
            ? Notification.warning
            : level === 'success'
              ? Notification.success
              : Notification.info;
      emit.call(Notification, message, options);
    } catch {
      // A build without the notification plugin still has to report a failure somehow.
      console.warn(`[wiki3 site] ${level}: ${message}`);
      if (level === 'error' || level === 'warning') void fallbackDialog({ title: 'Site publishing', body: message });
    }
  };

  const say: SiteUi['say'] = async (options) => {
    const actions = options.actions || [];
    if (!showDialog || !Dialog) {
      await fallbackDialog(options);
      return;
    }
    const body = document.createElement('div');
    const text = document.createElement('p');
    text.style.cssText = 'margin:0 0 10px;max-width:38rem;white-space:pre-wrap';
    text.textContent = options.body;
    body.append(text);
    if (options.link) {
      const link = document.createElement('a');
      link.href = options.link.href;
      link.textContent = options.link.text;
      link.target = '_blank';
      link.rel = 'noopener';
      body.append(link);
    }
    const buttons = actions.length
      ? [
          ...actions.map((action) => Dialog.createButton({ label: action.label })),
          Dialog.cancelButton({ label: 'Close' }),
        ]
      : [Dialog.okButton({ label: 'Close' })];
    const result = await showDialog({ title: options.title, body: new Widget({ node: body }), buttons });
    // The button that was pressed is the answer; the dialog is gone by the time it acts.
    actions.find((action) => action.label === result.button.label)?.run();
  };

  const askText: SiteUi['askText'] = async (options) => {
    if (apputils?.InputDialog?.getText && Dialog) {
      const result = await apputils.InputDialog.getText({
        title: options.title,
        body: options.body,
        placeholder: options.placeholder || '',
        buttons: [Dialog.cancelButton(), Dialog.okButton({ label: options.accept || 'OK' })],
      });
      return result.button.accept ? String(result.value ?? '') : null;
    }
    return window.prompt(options.body, '');
  };

  const ask: SiteUi['ask'] = async (options) => {
    if (!showDialog || !Dialog) {
      await fallbackDialog({ title: options.title, body: options.body });
      return false;
    }
    const body = document.createElement('p');
    body.style.cssText = 'margin:0;max-width:38rem';
    body.textContent = options.body;
    const result = await showDialog({
      title: options.title,
      body: new Widget({ node: body }),
      buttons: [
        Dialog.cancelButton({ label: options.reject || 'Cancel' }),
        Dialog.okButton({ label: options.accept }),
      ],
      defaultButton: 1,
    });
    return Boolean(result.button.accept);
  };

  const preview: SiteUi['preview'] = (options) => {
    const pages = options.pages;
    if (!pages.length) return;

    const body = document.createElement('div');
    body.style.cssText = 'display:flex;flex-direction:column;gap:8px;min-width:min(70vw,60rem)';

    const frame = document.createElement('iframe');
    // The page was written from notebook output, so it does not get this origin.
    frame.setAttribute('sandbox', 'allow-scripts allow-popups');
    frame.style.cssText = 'width:100%;height:60vh;border:1px solid var(--jp-border-color1,#ccc);background:#fff';

    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;align-items:center;gap:8px';
    const where = document.createElement('select');
    where.className = 'jp-mod-styled';
    where.style.cssText = 'margin-left:auto;max-width:28rem';
    for (const page of pages) {
      const option = document.createElement('option');
      option.value = page.path;
      option.textContent = page.path;
      where.append(option);
    }
    const draw = () => {
      const page = pages.find((entry) => entry.path === where.value) || pages[0];
      frame.srcdoc = page.html;
    };
    where.addEventListener('change', draw);

    const note = document.createElement('span');
    note.textContent = `${pages.length} page${pages.length === 1 ? '' : 's'} — nothing is uploaded`;
    note.style.cssText = 'opacity:.75';
    bar.append(note, where);
    body.append(bar, frame);

    const first =
      pages.find((page) => page.path === '/wiki/index.html') || pages[0];
    where.value = first.path;
    draw();

    if (!showDialog || !Dialog) {
      const root = document.createElement('div');
      root.style.cssText = 'position:fixed;inset:0;z-index:10000;padding:5vh 5vw;background:rgba(0,0,0,.5)';
      body.style.background = 'var(--jp-layout-color1,#fff)';
      body.style.padding = '16px';
      root.append(body);
      root.addEventListener('click', (event) => {
        if (event.target === root) root.remove();
      });
      document.body.append(root);
      return;
    }

    void showDialog({
      title: options.title,
      body: new Widget({ node: body }),
      buttons: [Dialog.okButton({ label: 'Close' })],
    });
  };

  return {
    set: (patch) => item.set(patch),
    notify,
    ask,
    say,
    askText,
    preview,
  };
}
