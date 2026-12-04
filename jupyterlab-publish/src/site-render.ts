/**
 * Build the site from the browser's drive, in the browser.
 *
 * The drive is the source of truth: the notebooks a reader sees, the notebooks the author
 * edits, and the notebooks that get published are the same files. That is the point of
 * doing this here rather than in the build -- a save is enough for the page to be current,
 * and there is no second copy to fall out of step with.
 *
 * Pages come from the HTML exporter: the same renderer that writes a downloaded page
 * writes a published one, differing only in the template it is handed. Anything else
 * would be a second definition of what a notebook looks like.
 */

import {
  Action,
  NAV_TEMPLATE_URL,
  SITE_TEMPLATE,
  asPreview,
} from './site-chrome';
import { PAGE_STYLESHEETS } from './site-theme';
import { NotebookRecord, sha256Hex } from './site-cache';
import { Renderer, TemplateSettings, loadRenderer } from './renderer';
import type { BundleFile } from './wiki3-publish';

/** The slice of the contents service this module reads. */
export interface ContentsLike {
  get(path: string, options?: { content?: boolean; format?: 'json' | 'text' | 'base64' }): Promise<any>;
}

export interface SiteRenderOptions {
  contents: ContentsLike;
  /** Limit the render to these notebooks, for a save that only changed one. */
  paths?: string[];
  /** Skip the directory indexes. A one-page update does not change them. */
  indexes?: boolean;
  onStatus?: (text: string) => void;
  /**
   * What the last pass knew. With it, a notebook whose source has not changed is not
   * rendered again -- its page is still in the store, under its own content hash.
   */
  cache?: {
    /** Identity of the renderer (code + stylesheet). */
    renderer: string;
    records: Record<string, NotebookRecord>;
    /** Signatures of the directory indexes from the last pass. */
    indexes?: Record<string, { signature: string }>;
    /** Read a stored file's text, for the pages that do not need rendering again. */
    read: (path: string) => Promise<string | null>;
  };
}

export interface RenderedPage {
  /** Path the page is published at, e.g. `/wiki/map.html`. */
  path: string;
  title: string;
  /** Absent when the page was reused from the store: its HTML did not change. */
  html?: string;
}

export interface RenderedSite {
  /** Only what this pass rendered. Everything else is already in the store. */
  files: BundleFile[];
  /** Every path the site is made of, rendered now or reused. */
  paths: string[];
  pages: RenderedPage[];
  notebooks: number;
  /** How many notebooks actually had to be rendered. */
  rendered: number;
  /** For the next pass: what was rendered, and from which source. */
  records: Record<string, NotebookRecord>;
  /** For the next pass: signature of each directory index. */
  indexes: Record<string, { signature: string }>;
}

interface Listed {
  name: string;
  path: string;
  type: string;
  /** The drive's own stamp, used as a fast path past even reading the file. */
  last_modified?: string;
  size?: number;
}

interface RenderedNotebook {
  path: string;
  dir: string;
  title: string;
  html: string;
  json: string;
}

/** What an index needs to know about a notebook, rendered now or in an earlier pass. */
interface Entry {
  path: string;
  dir: string;
  title: string;
}

// ---- paths -----------------------------------------------------------------
// The drive's paths are the site's paths. A notebook at `map.ipynb` is the page at
// `/wiki/map.html`, and its source is downloadable from `/files/map.ipynb`.

const encodePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/');
const pagePathOf = (notebook: string): string => `/wiki/${notebook.replace(/\.ipynb$/i, '.html')}`;
const sourcePathOf = (notebook: string): string => `/files/${notebook}`;
const indexPathOf = (dir: string): string => (dir ? `/wiki/${dir}/index.html` : '/wiki/index.html');
const dirOf = (path: string): string => {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
};
const stemOf = (path: string): string => (path.split('/').pop() || path).replace(/\.ipynb$/i, '');
const joinText = (value: unknown): string =>
  Array.isArray(value) ? value.join('') : value === undefined || value === null ? '' : String(value);

/**
 * The settings and template the site hands the exporter.
 *
 * The template extends the exporter's document, so the cells, the stylesheet and
 * everything else about how a notebook looks stay the exporter's.
 */
async function siteSettings(): Promise<TemplateSettings> {
  return {
    template: 'wiki3-site',
    templates: [
      { name: 'wiki3-site', source: SITE_TEMPLATE },
      { name: 'wiki-nav', source: await addonTemplate(NAV_TEMPLATE_URL) },
    ],
  };
}

async function findNotebooks(contents: ContentsLike, path: string, found: Listed[]): Promise<void> {
  let listing: any;
  try {
    listing = await contents.get(path, { content: true });
  } catch {
    // A directory that cannot be read is one the site cannot show. Skipping it beats
    // failing the whole publish for a folder that is not there.
    return;
  }

  const entries: Listed[] = Array.isArray(listing?.content) ? listing.content : [];
  for (const entry of entries) {
    if (!entry?.name || entry.name.startsWith('.')) continue;
    if (entry.type === 'directory') {
      await findNotebooks(contents, entry.path, found);
      continue;
    }
    if (/\.ipynb$/i.test(entry.name)) found.push(entry);
  }
}

function titleOf(cells: any[], path: string): string {
  for (const cell of cells) {
    if (cell?.cell_type !== 'markdown') continue;
    for (const line of joinText(cell.source).split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('#')) return trimmed.replace(/^#+\s*/, '').trim();
    }
  }
  // No heading to go on: make the filename presentable rather than show it raw.
  return stemOf(path).replace(/[-_]/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase());
}

/** Breadcrumbs from the wiki root down to the directory a page is in. */
function breadcrumbsFor(dir: string): Array<{ name: string; href: string }> {
  if (!dir) return [];
  const parts = dir.split('/');
  return parts.map((name, index) => ({
    name,
    href: indexPathOf(parts.slice(0, index + 1).join('/')),
  }));
}

/** The page an exporter-rendered notebook becomes, published at its own path. */
function pageFor(notebook: RenderedNotebook): RenderedPage {
  return { path: pagePathOf(notebook.path), title: notebook.title, html: notebook.html };
}

/** What a notebook page's navigation offers beyond the breadcrumbs. */
function actionsFor(path: string): Action[] {
  return [
    { label: 'edit', href: `/notebooks/index.html?path=${encodePath(path)}` },
    { label: 'lab', href: `/lab/index.html?path=${encodePath(path)}` },
    { label: 'down', href: sourcePathOf(path), download: true },
  ];
}

/**
 * Where the editor that publishes lives.
 *
 * A published host serves a drive of its own -- the build's notebooks -- so opening the
 * editor there and pressing publish would put *that* copy live. The button is therefore
 * only offered by the drafting host, which is where the author's drive actually is.
 */
function publishOrigin(): string {
  if (typeof location === 'undefined') return '';
  return location.hostname.endsWith('.workers.dev') ? location.origin : '';
}

/** A template from the addon, fetched once. */
const templateCache = new Map<string, Promise<string>>();
function addonTemplate(url: string): Promise<string> {
  let pending = templateCache.get(url);
  if (!pending) {
    pending = fetch(url, { cache: 'force-cache' })
      .then((response) => (response.ok ? response.text() : ''))
      .catch(() => '');
    templateCache.set(url, pending);
  }
  return pending;
}

/** The addon's index template, fetched once. */
let indexPathPromise: Promise<string> | null = null;
function indexPathTemplate(): Promise<string> {
  if (!indexPathPromise) {
    indexPathPromise = fetch('/static/wiki-index.j2', { cache: 'force-cache' })
      .then((response) => (response.ok ? response.text() : ''))
      .catch(() => '');
  }
  return indexPathPromise;
}

/**
 * The index for one directory: the notebooks in it, then the folders below it.
 *
 * The markup is the addon's `wiki_index.html.j2` -- the template this site has always used
 * for its listings. This function only decides what it is told.
 */
async function indexFor(
  renderer: Renderer,
  dir: string,
  notebooks: Entry[]
): Promise<RenderedPage> {
  const here = notebooks.filter((notebook) => notebook.dir === dir);
  const below = notebooks.filter(
    (notebook) => notebook.dir.startsWith(dir ? `${dir}/` : '') && notebook.dir !== dir
  );
  const folders = [
    ...new Set(
      below.map((notebook) => notebook.dir.slice(dir ? dir.length + 1 : 0).split('/')[0])
    ),
  ].sort();

  const href = (notebook: Entry): string =>
    notebook.path.slice(notebook.dir ? notebook.dir.length + 1 : 0).replace(/\.ipynb$/i, '.html');

  const entries = here
    .slice()
    .sort((a, b) => stemOf(a.path).localeCompare(stemOf(b.path)))
    .map((notebook) => ({
      html_href: href(notebook),
      edit_href: `/notebooks/index.html?path=${encodePath(notebook.path)}`,
      lab_href: `/lab/index.html?path=${encodePath(notebook.path)}`,
      download_href: sourcePathOf(notebook.path),
      static_href: pagePathOf(notebook.path),
      title_attr: notebook.title,
      rel_display: stemOf(notebook.path),
    }));

  const title = dir ? dir.split('/').pop() || 'Wiki' : 'Wiki';
  const html = await renderer.renderTemplate(await indexPathTemplate(), {
    title,
    toolbar_title: dir ? title : 'Wiki3.ai index',
    breadcrumbs: breadcrumbsFor(dir),
    entries,
    subdirs: folders.map((name) => ({ name, href: `./${encodePath(name)}/index.html` })),
    stylesheets: PAGE_STYLESHEETS,
    publish_origin: publishOrigin(),
  });

  return { path: indexPathOf(dir), title, html };
}

/**
 * Everything the site is made of, built from the drive.
 *
 * The notebook sources travel with their pages so a published copy is not a dead end:
 * the download link on a page hands back the file the page was rendered from, not the
 * copy that happened to be in the build.
 */
export async function renderSite(options: SiteRenderOptions): Promise<RenderedSite> {
  const { contents, onStatus = () => undefined } = options;
  const renderer: Renderer = await loadRenderer();
  const shared = options.cache ?? null;
  const read = shared?.read;

  /** A record is usable only if the same renderer produced the page it describes. */
  const usable = (record?: NotebookRecord): NotebookRecord | null =>
    shared && record && record.renderedWith === shared.renderer ? record : null;

  onStatus('Reading the notebook drive…');
  const listed: Listed[] = [];
  if (options.paths?.length) {
    listed.push(...options.paths.map((path) => ({ name: path, path, type: 'notebook' })));
  } else {
    await findNotebooks(contents, '', listed);
  }
  listed.sort((a, b) => a.path.localeCompare(b.path));

  const files: BundleFile[] = [];
  const paths: string[] = [];
  const pages: RenderedPage[] = [];
  const records: Record<string, NotebookRecord> = {};
  const entries: Entry[] = [];
  let rendered = 0;
  let reused = 0;

  for (const [index, entry] of listed.entries()) {
    const path = entry.path;
    const known = usable(shared?.records[path]);

    // Fast path: the drive says the file has not moved, so it is not even read. A page and
    // its source have to still be in the store -- a cleared store invalidates the record.
    if (known && read && entry.last_modified && known.modified === entry.last_modified && known.size === entry.size) {
      const page = await read(pagePathOf(path));
      const source = await read(sourcePathOf(path));
      if (page && source) {
        reused += 1;
        entries.push({ path, dir: known.dir, title: known.title });
        paths.push(pagePathOf(path), sourcePathOf(path));
        pages.push({ path: pagePathOf(path), title: known.title });
        records[path] = known;
        continue;
      }
    }

    onStatus(`Reading ${path} (${index + 1}/${listed.length})…`);
    const model = await contents.get(path, { content: true, format: 'json' });
    const content = model?.content;
    if (!content || !Array.isArray(content.cells)) {
      throw new Error(`${path} did not come back as a notebook, so it cannot be rendered.`);
    }

    // The saved JSON is the input to the render, so its hash is what decides whether the
    // page can be kept. `last_modified` is a hint; this is the answer.
    const sourceHash = await sha256Hex(JSON.stringify(content));
    if (known && read && known.sourceHash === sourceHash) {
      const page = await read(pagePathOf(path));
      if (page) {
        reused += 1;
        entries.push({ path, dir: known.dir, title: known.title });
        paths.push(pagePathOf(path), sourcePathOf(path));
        pages.push({ path: pagePathOf(path), title: known.title });
        records[path] = {
          ...known,
          modified: entry.last_modified ?? known.modified,
          size: entry.size ?? known.size,
        };
        continue;
      }
    }

    onStatus(`Rendering ${path} (${index + 1}/${listed.length})…`);
    const dir = dirOf(path);
    const title = titleOf(content.cells, path);
    // Rendering is a function of the saved JSON: this reads cells and outputs, and there
    // is no kernel, session or model in this path to execute anything with. The document
    // comes from the exporter, with a template that adds the site's own navigation.
    const html = await renderer.renderNotebook(content, await siteSettings(), {
      page_title: title,
      stylesheets: PAGE_STYLESHEETS,
      content_class: 'wiki-main',
      // The bar's markup is the addon's template; only its content is decided here.
      breadcrumbs: breadcrumbsFor(dir),
      title,
      actions: actionsFor(path),
      publish_path: pagePathOf(path),
      publish_origin: publishOrigin(),
    });
    const notebook: RenderedNotebook = {
      path,
      dir,
      title,
      html,
      json: JSON.stringify(content, null, 2),
    };
    const page = pageFor(notebook);

    files.push(
      { path: page.path, text: page.html, type: 'text/html; charset=utf-8' },
      { path: sourcePathOf(path), text: notebook.json, type: 'application/json' },
    );
    pages.push(page);
    entries.push({ path, dir: notebook.dir, title: notebook.title });
    paths.push(page.path, sourcePathOf(path));
    records[path] = {
      sourceHash,
      title: notebook.title,
      dir: notebook.dir,
      renderedWith: shared?.renderer ?? '',
      modified: entry.last_modified,
      size: entry.size,
    };
    rendered += 1;
  }

  const indexRecords: Record<string, { signature: string }> = {};

  if (options.indexes !== false) {
    // One index per directory that has something in it, plus the root.
    const dirs = new Set<string>(['']);
    for (const entry of entries) {
      let dir = entry.dir;
      while (dir) {
        dirs.add(dir);
        dir = dirOf(dir);
      }
    }

    for (const dir of [...dirs].sort()) {
      const signature = await sha256Hex(
        JSON.stringify({
          // Everything an index shows: the notebooks in this directory, by name and title,
          // and the folders below it. The renderer is part of it because the chrome is.
          here: entries
            .filter((entry) => entry.dir === dir)
            .map((entry) => [stemOf(entry.path), entry.title])
            .sort(),
          below: [
            ...new Set(
              entries
                .filter((entry) => entry.dir !== dir && entry.dir.startsWith(dir ? `${dir}/` : ''))
                .map((entry) => entry.dir.slice(dir ? dir.length + 1 : 0).split('/')[0]),
            ),
          ].sort(),
          renderer: shared?.renderer ?? '',
        }),
      );

      const known = shared?.indexes?.[dir];
      if (shared && read && known?.signature === signature) {
        const stored = await read(indexPathOf(dir));
        if (stored) {
          paths.push(indexPathOf(dir));
          pages.push({ path: indexPathOf(dir), title: dir ? dir.split('/').pop() || 'Wiki' : 'Wiki' });
          indexRecords[dir] = { signature };
          continue;
        }
      }

      const page = await indexFor(renderer, dir, entries);
      files.push({ path: page.path, text: page.html, type: 'text/html; charset=utf-8' });
      pages.push(page);
      paths.push(page.path);
      indexRecords[dir] = { signature };
    }
  }

  onStatus(
    rendered === 0
      ? `Nothing changed — ${entries.length} notebook(s) already rendered.`
      : `${rendered} of ${entries.length} notebook(s) rendered, ${reused} already current.`,
  );
  console.log(
    `[wiki3 render] ${rendered} rendered, ${reused} reused, ${entries.length} notebook(s)` +
    `, renderer=${(shared?.renderer ?? 'none').slice(0, 8)}`,
  );

  return { files, paths, pages, notebooks: entries.length, rendered, records, indexes: indexRecords };
}

/** The HTML for a preview of one page: the same page, minus what a blob URL cannot load. */
export function pageHtml(site: RenderedSite, path?: string): string | null {
  const withHtml = site.pages.filter((page) => page.html);
  const wanted =
    (path && withHtml.find((page) => page.path === path)) ||
    withHtml.find((page) => page.path === '/wiki/index.html') ||
    withHtml[0];
  return wanted?.html ?? null;
}

/** The same, already stripped for a `blob:`/`srcdoc` preview. */
export function previewOf(site: RenderedSite, path?: string): string | null {
  const html = pageHtml(site, path);
  return html ? asPreview(html) : null;
}
