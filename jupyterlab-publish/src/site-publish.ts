/**
 * Sync the site this browser holds to the account that owns it.
 *
 * By the time this runs the work is already done: the pages were rendered and stored when
 * notebooks were saved. Syncing reads that store and uploads it, then moves one pointer.
 * Nothing is rendered here that a save would have rendered differently, which is what
 * makes "the site" a thing that exists in the browser rather than in a deploy.
 *
 * This is the only step that needs Cloudflare, and it is the only step that can ask.
 */

import { ContentsLike, RenderedSite, previewOf, renderSite } from './site-render';
import { asPreview } from './site-chrome';
import { rendererIdentitySource } from './renderer';
import { clearPending, loadEngine, refreshSyncBadge, siteStore, storeWholeSite, treeFor } from './save-publish';
import { loadRecords, rendererIdentity, saveRecords, storeReader } from './site-cache';
import { Wiki3Result, publishFiles } from './wiki3-publish';

// ---- a small overlay -------------------------------------------------------
// apputils in a federated bundle does not reliably expose showDialog, and a sync that
// silently does nothing is worse than an unstyled box.

function overlay(title: string) {
  const root = document.createElement('div');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', title);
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

  const line = document.createElement('p');
  line.textContent = 'Starting…';
  line.style.cssText = 'margin:0 0 16px;opacity:.85';

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap';

  box.append(heading, line, actions);
  root.append(box);
  document.body.append(root);

  const button = (label: string, onClick: () => void, primary = false) => {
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

  const note = (text: string) => {
    const element = document.createElement('p');
    element.style.cssText = 'margin:0 0 10px';
    element.textContent = text;
    box.insertBefore(element, actions);
    return element;
  };

  const link = (href: string, text: string) => {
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
    setStatus: (text: string) => {
      line.textContent = text;
    },
    note,
    link,
    button,
    close: () => root.remove(),
    setHeading: (text: string) => {
      heading.textContent = text;
    },
  };
}

/**
 * Show a rendered page in place. No server, no auth, and nothing is uploaded.
 *
 * The page goes in a sandboxed iframe: a page written from notebook output is not
 * something to hand the app's own origin, and a preview that closes with Escape is easier
 * to try than a tab that has to be found again.
 */
function showPreview(site: RenderedSite, path?: string, load?: (path: string) => Promise<string | null>): boolean {
  const start =
    (path && site.pages.find((page) => page.path === path)) ||
    site.pages.find((page) => page.path === '/wiki/index.html') ||
    site.pages[0];
  if (!start) return false;

  const root = document.createElement('div');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Preview');
  root.style.cssText = 'position:fixed;inset:0;z-index:10001;display:flex;flex-direction:column;background:rgba(0,0,0,.6)';

  const bar = document.createElement('div');
  bar.style.cssText =
    'display:flex;gap:12px;align-items:center;padding:8px 12px;' +
    'background:var(--jp-layout-color1,#fff);color:var(--jp-ui-font-color1,#111);font:13px system-ui,sans-serif';

  const label = document.createElement('span');
  label.textContent = 'Preview — nothing is uploaded';

  const picker = document.createElement('select');
  picker.style.cssText = 'margin-left:auto;font:inherit;padding:4px;max-width:min(28rem,50vw)';
  for (const page of site.pages) {
    const option = document.createElement('option');
    option.value = page.path;
    option.textContent = page.path;
    picker.append(option);
  }
  picker.value = start.path;

  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Close';
  close.style.cssText =
    'padding:5px 12px;border-radius:4px;border:1px solid var(--jp-border-color1,#ccc);' +
    'background:var(--jp-layout-color2,#eee);cursor:pointer;font:inherit';

  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts allow-popups');
  frame.style.cssText = 'flex:1;border:0;background:#fff;margin:8px;box-shadow:0 10px 40px rgba(0,0,0,.3)';

  // A page that was not re-rendered has no HTML here: it is unchanged, and its bytes are
  // in the store. Read it from there rather than re-rendering just to look at it.
  const draw = async () => {
    const rendered = previewOf(site, picker.value);
    if (rendered) {
      frame.srcdoc = rendered;
      return;
    }
    const stored = load ? await load(picker.value) : null;
    frame.srcdoc = stored
      ? asPreview(stored)
      : '<p>This page is unchanged, and its copy could not be read from this browser.</p>';
  };

  const dismiss = () => {
    root.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') dismiss();
  };

  picker.addEventListener('change', () => void draw());
  close.addEventListener('click', dismiss);
  document.addEventListener('keydown', onKey);

  bar.append(label, picker, close);
  root.append(bar, frame);
  document.body.append(root);
  draw();
  close.focus();
  return true;
}

export interface PublishSiteOptions {
  contents: ContentsLike;
  /**
   * Which site to point at. The drafting host's own content is what syncing moves; `prod`
   * promotes that same tree to the published site (wiki3.dev), which is a pointer change
   * and uploads nothing new.
   */
  pointer?: 'draft' | 'prod';
  /** Render and store, but do not touch Cloudflare. */
  previewOnly?: boolean;
  /** Re-draw the "not synced" badge; the caller owns what clicking it does. */
  onSync?: () => void;
}

export interface PublishSiteOutcome {
  site: RenderedSite;
  result?: Wiki3Result;
}

/**
 * Is this the host the editor belongs to?
 *
 * Editing on the published host is not the same as publishing from it. The pages this
 * browser holds live in *this origin's* storage, so an editor on the published host is a
 * second drive that can silently diverge from the drafting one; and the published Worker
 * holds no signing secret, so a sync there could only fail — after asking for consent, and
 * with the error arriving as a ticket request the author cannot act on. One editing origin
 * is the only arrangement that stays honest, so anything else is turned away early.
 */
export async function isDraftingHost(): Promise<boolean> {
  if (/\.workers\.dev$/i.test(location.host) || /^(localhost|127\.)/i.test(location.host)) return true;
  const engine = await loadEngine();
  const config = await engine.loadConfig().catch(() => ({}));
  try {
    return Boolean(config.draftOrigin) && new URL(config.draftOrigin).host === location.host;
  } catch {
    return false;
  }
}

/** Say where editing happens, and offer the way there. */
export async function showDraftingNotice(): Promise<void> {
  const engine = await loadEngine();
  const config = await engine.loadConfig().catch(() => ({}));
  const origin = String(config.draftOrigin || '').replace(/\/+$/, '');

  const ui = overlay('The editor runs on the drafting site');
  ui.setStatus(
    'This is the published site: it serves what was published. Its copy of the pages is a ' +
      'different drive from the one the editor uses, and it cannot sign a publish, so nothing here is uploaded.',
  );
  if (origin) {
    ui.note('Pages saved on this host stay in this host’s storage, so the edit belongs there.');
    ui.link(`${origin}/lab/index.html`, `Open the editor at ${origin} ↗`);
  }
  ui.button('Close', ui.close, true).focus();
}

/**
 * Make the published site serve the tree this browser last synced.
 *
 * Not a publish: the draft already points at a tree in the bucket, so this authorises one
 * request and copies a pointer. Nothing is rendered, read or uploaded -- a promotion costs
 * exactly one round trip, and a site with no changes is promoted as cheaply as one that has
 * a hundred.
 */
export async function promoteSiteToLive(): Promise<{ cid?: string } | null> {
  const ui = overlay('Publish to wiki3.ai');
  try {
    ui.setStatus('Making the synced tree live…');
    const engine = await loadEngine();
    const result = await engine.promoteDraft({
      onStatus: ui.setStatus,
      onLog: (text: string) => console.log('[wiki3 live]', text),
    });

    ui.setHeading('Published');
    ui.setStatus('wiki3.ai now serves the tree you synced. Nothing was uploaded.');
    ui.button('Close', ui.close, true).focus();
    return result;
  } catch (error) {
    ui.setHeading('Publish failed');
    ui.setStatus(`${(error as Error)?.message || error}`);
    ui.button('Close', ui.close, true).focus();
    return null;
  }
}

/**
 * Bring the browser's copy of the site up to date, then send it to the site's account.
 *
 * The upload sends bytes that were already in the store -- `files: []` is not a trick, it
 * is the statement that nothing here needs to render first. If a page had not been saved,
 * the sync would publish the page from its last save, which is the honest behaviour: the
 * site is what the editor made, not what this dialog guessed.
 */
export async function publishSiteFromDrive(options: PublishSiteOptions): Promise<PublishSiteOutcome> {
  const ui = overlay('Syncing this site');
  let site: RenderedSite | null = null;
  let previewButton: HTMLButtonElement | null = null;
  let readPage: ((path: string) => Promise<string | null>) | null = null;

  const offerPreview = (rendered: RenderedSite) => {
    site = rendered;
    if (!previewButton) {
      previewButton = ui.button('Preview', () => showPreview(rendered, undefined, readPage || undefined), false);
    }
  };

  try {
    // What the last pass knew, so a notebook that has not changed is not rendered again.
    const store = await siteStore();
    const renderer = await rendererIdentity(await rendererIdentitySource());
    const records = await loadRecords(store);
    const read = storeReader(store);
    readPage = read;

    const rendered = await renderSite({
      contents: options.contents,
      onStatus: ui.setStatus,
        cache: { renderer, records: records.notebooks, indexes: records.indexes, read },
    });
    offerPreview(rendered);

    if (options.previewOnly) {
      ui.setHeading('Preview');
      ui.setStatus(`${rendered.pages.length} page(s); ${rendered.rendered} rendered now. Nothing was uploaded.`);
      ui.button('Sync now', () => {
        ui.close();
        void publishSiteFromDrive({ ...options, previewOnly: false }).catch(() => undefined);
      }, true);
      ui.button('Close', ui.close, false);
      return { site: rendered };
    }

    // Only the pages that were rendered are written; everything else is already in the
    // store under the hash the tree will name.
    if (rendered.files.length) await storeWholeSite(rendered);
    const tree = treeFor(store, rendered.paths);
    await saveRecords(store, {
      version: 1,
      renderer,
      notebooks: rendered.records,
      indexes: rendered.indexes,
    });

    ui.setStatus('Uploading to Cloudflare — this is the only step that needs your account…');
    const result = await publishFiles([], {
      target: 'site',
      pointer: options.pointer ?? '',
      tree,
      store,
      onStatus: ui.setStatus,
      onLog: (text) => console.log('[wiki3 sync]', text),
    });

    clearPending();
    refreshSyncBadge(options.onSync || (() => undefined));

    ui.setHeading('Synced');
    ui.setStatus('');
    ui.note(`${result.files} path(s) live, ${result.uploaded} new blob(s), ${result.blobs} blob(s) in total.`);
    if (result.cid) ui.note(`site ${result.cid.slice(0, 12)}`);
    ui.link(result.url || location.origin, result.url || location.origin);
    ui.button('Close', ui.close, true);
    return { site: rendered, result };
  } catch (error) {
    const message = String((error as Error)?.message || error);
    console.error('[wiki3 sync]', error);
    ui.setHeading('Sync failed');
    ui.setStatus(message);
    if (site) {
      ui.note('The pages are stored in this browser; only the upload failed. Nothing is lost.');
      if (!previewButton) {
        previewButton = ui.button('Preview', () => showPreview(site as RenderedSite, undefined, readPage || undefined), true);
      }
    }
    if (/client|oauth|session/i.test(message)) {
      ui.link('/wiki3/setup', 'Open publisher setup ↗');
    }
    ui.button('Close', ui.close, false);
    throw error;
  }
}
