// Node check of the in-browser site builder, against a stub drive and a stub renderer.
//
//   npm run build:ts && node test/site-render.mjs
//
// tsc emits extensionless relative imports (the bundle resolves them, Node does not), so
// the modules are copied to a temp directory with the specifiers made explicit. The
// renderer itself is stubbed: it is loaded in the browser from a URL, and this test is
// about what the site builder does with the HTML it is handed.

import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const lib = join(here, '..', 'lib');
const staged = mkdtempSync(join(tmpdir(), 'wiki3-site-render-'));

// Stands in for the exporter's standalone module. It records what it was asked to
// render, and returns a document built from the template variables, so the checks below
// can see both what went in and what came out.
const stubRenderer = `
const seen = [];
export const PAGE_STYLE = ':root { --stub: 1 }';
export const RENDERER_VERSION = 'test';
export async function renderNotebook(notebook, settings, variables = {}) {
  seen.push({ notebook, settings, variables });
  const markdown = (notebook.cells || [])
    .filter((cell) => cell.cell_type === 'markdown')
    .map((cell) => '<p>' + (Array.isArray(cell.source) ? cell.source.join('') : cell.source) + '</p>')
    .join('');
  // The bar is the addon's template; the site's job is to hand it the right data, so that
  // is what is recorded here.
  const nav = {
    title: variables.title,
    breadcrumbs: variables.breadcrumbs || [],
    actions: variables.actions || [],
    publish_path: variables.publish_path,
    templates: (settings.templates || []).map((template) => template.name),
  };
  return '<!doctype html><html><head><title>' + (variables.page_title || '') +
    '</title></head><body>' + markdown +
    '<script type="application/json" id="nav">' + JSON.stringify(nav) + '</script></body></html>';
}
export const rendered = seen;
const templates = [];
export const renderedTemplates = templates;
export async function renderTemplate(source, context) {
  templates.push({ source, context });
  const rows = (context.entries || []).map((entry) =>
    '<li class="wiki-row" role="listitem">' +
    '<div class="wiki-actions"><a class="jp-Button wiki-action-button" href="' + entry.edit_href + '">edit</a></div>' +
    '<span class="wiki-name"><a href="' + entry.html_href + '" title="' + entry.title_attr + '">' +
    entry.rel_display + '</a></span></li>').join('');
  const dirs = (context.subdirs || []).map((dir) => '<a href="' + dir.href + '">' + dir.name + '</a>').join('');
  const sheets = (context.stylesheets || []).map((sheet) => '<link rel="stylesheet" href="' + sheet.href + '">').join('');
  return '<html><head>' + sheets + '<title>' + context.title + '</title></head><body>' +
    '<div class="wiki-toolbar"></div>' + rows + dirs + '</body></html>';
}
export const loadRenderer = async () => ({ PAGE_STYLE, RENDERER_VERSION, renderNotebook, renderTemplate });
`;
writeFileSync(join(staged, 'renderer.js'), stubRenderer);
copyFileSync(join(lib, 'site-cache.js'), join(staged, 'site-cache.js'));
copyFileSync(join(lib, 'site-chrome.js'), join(staged, 'site-chrome.js'));
copyFileSync(join(lib, 'site-theme.js'), join(staged, 'site-theme.js'));
writeFileSync(
  join(staged, 'site-render.js'),
  readFileSync(join(lib, 'site-render.js'), 'utf8')
    .replace(/from '\.\/renderer'/, "from './renderer.js'")
    .replace(/from '\.\/site-chrome'/, "from './site-chrome.js'")
    .replace(/from '\.\/site-theme'/, "from './site-theme.js'")
    .replace(/from '\.\/site-cache'/, "from './site-cache.js'"),
);

// The index page is the addon's template; the site only fetches it and hands over data.
const addonTemplate = readFileSync(join(here, '..', '..', 'jupyterlite_wiki_addon', 'templates', 'wiki_index.html.j2'), 'utf8');
const fetched = [];
globalThis.fetch = async (url) => {
  fetched.push(String(url));
  return new Response(addonTemplate, { status: 200 });
};

const { renderSite, previewOf } = await import(pathToFileURL(join(staged, 'site-render.js')).href);
const { rendered } = await import(pathToFileURL(join(staged, 'renderer.js')).href);

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + detail}`);
  if (!ok) failures++;
};

const notebook = (heading) => ({
  cells: [
    { cell_type: 'markdown', source: [`# ${heading}\n`, 'some prose'] },
    { cell_type: 'code', source: '1 + 1', outputs: [{ output_type: 'stream', name: 'stdout', text: '2\n' }] },
  ],
  metadata: { kernelspec: { language: 'python', name: 'python3' } },
});

const drive = {
  '': [
    { name: 'map.ipynb', path: 'map.ipynb', type: 'notebook' },
    { name: 'notes', path: 'notes', type: 'directory' },
    { name: '.ipynb_checkpoints', path: '.ipynb_checkpoints', type: 'directory' },
    { name: 'utils', path: 'utils', type: 'directory' },
  ],
  notes: [
    { name: 'one.ipynb', path: 'notes/one.ipynb', type: 'notebook' },
    { name: 'two.ipynb', path: 'notes/two.ipynb', type: 'notebook' },
  ],
  '.ipynb_checkpoints': [{ name: 'map-checkpoint.ipynb', path: '.ipynb_checkpoints/map-checkpoint.ipynb', type: 'notebook' }],
  utils: [{ name: 'widget.js', path: 'utils/widget.js', type: 'file' }],
};

const titles = { 'map.ipynb': 'The Map', 'notes/one.ipynb': 'One', 'notes/two.ipynb': 'Two' };

const contents = {
  async get(path, options = {}) {
    if (options.format === 'json') {
      if (!titles[path]) throw new Error(`no notebook at ${path}`);
      return { type: 'notebook', content: notebook(titles[path]) };
    }
    if (!drive[path]) throw new Error(`no directory at ${path}`);
    return { type: 'directory', content: drive[path] };
  },
};

const site = await renderSite({ contents });
const paths = site.files.map((file) => file.path);
const page = (path) => site.files.find((file) => file.path === path);

check('renders one page per notebook', ['/wiki/map.html', '/wiki/notes/one.html', '/wiki/notes/two.html']
  .every((path) => paths.includes(path)), paths.filter((p) => p.endsWith('.html')).join(' '));
check('checkpoints are not pages', !paths.some((path) => path.includes('checkpoint')));
check('files that are not notebooks are not pages', !paths.includes('/wiki/utils/widget.js'));
check('a page carries its notebook source', paths.includes('/files/notes/one.ipynb'));
check('an index per directory, plus the root',
  ['/wiki/index.html', '/wiki/notes/index.html'].every((path) => paths.includes(path)) && !paths.includes('/wiki/utils/index.html'));
check('nothing is rendered for an empty directory', !paths.includes('/wiki/utils/index.html'));
check('every notebook went through the exporter',
  rendered.length === 3, `${rendered.length} render(s)`);
check('the exporter was given the saved notebook, not a summary',
  rendered[0].notebook.cells.length === 2 && rendered[0].notebook.metadata.kernelspec.language === 'python');
check('the exporter was asked for the site template',
  rendered[0].settings.template === 'wiki3-site' &&
    rendered[0].settings.templates.some((template) => template.name === 'wiki3-site'));
check('a published page loads the enhancement, marked as external',
  rendered[0].settings.templates[0].source.includes('/static/wiki_behavior.js') &&
    rendered[0].settings.templates[0].source.includes('data-wiki3-external'));

const mapPage = page('/wiki/map.html').text;
check('page title comes from the first heading', /<title>The Map<\/title>/.test(mapPage), mapPage.match(/<title>.*<\/title>/)?.[0]);
check('the rendered body is on the page', mapPage.includes('some prose'), 'no body');
const navOf = (html) =>
  JSON.parse(html.match(/<script type="application\/json" id="nav">(.*?)<\/script>/)[1]);
const mapNav = navOf(mapPage);
check('the bar is the addon template, given the page data',
  mapNav.templates.includes('wiki-nav') && mapNav.title === 'The Map',
  JSON.stringify(mapNav.templates));
check('the bar links to the editor and the source',
  mapNav.actions.some((action) => action.href === '/notebooks/index.html?path=map.ipynb') &&
    mapNav.actions.some((action) => action.href === '/files/map.ipynb' && action.download));
check('the bar offers publish for that page', mapNav.publish_path === '/wiki/map.html');
check('a nested page is given its breadcrumbs',
  navOf(page('/wiki/notes/one.html').text).breadcrumbs.some((crumb) => crumb.href === '/wiki/notes/index.html'));

const rootIndex = page('/wiki/index.html').text;
check('the root index lists the notebook', rootIndex.includes('href="map.html"'));
check('the root index links the folder', rootIndex.includes('href="./notes/index.html"'));
check('the nested index lists its notebooks only',
  page('/wiki/notes/index.html').text.includes('href="one.html"') && !page('/wiki/notes/index.html').text.includes('map.html'));
check('an index links the addon\'s stylesheets',
  ['/static/jupyterlab.css', '/static/wiki.css', 'theme-light-extension']
    .every((href) => rootIndex.includes(href)),
  rootIndex.slice(0, 400));
check('an index is rendered from the addon\'s template',
  fetched.includes('/static/wiki-index.j2') && addonTemplate.includes('wiki-action-button'),
  fetched.join(' '));

check('the sources written are the notebooks, as JSON',
  page('/files/notes/one.ipynb').text.includes('"cell_type": "markdown"'));
check('every page names itself in pages[]', site.pages.length === site.files.filter((f) => f.path.endsWith('.html')).length);
check('a preview drops the external references',
  !previewOf(site, '/wiki/map.html').includes('/static/wiki_behavior.js') &&
  previewOf(site, '/wiki/map.html').includes('some prose'));

// ---- a second pass over an unchanged drive --------------------------------
// The pages the first pass produced stand in for what the store would hold, and the
// records it returned are what the next pass is given.
const stored = new Map(site.files.map((file) => [file.path, file.text]));
const cache = {
  renderer: '',
  records: site.records,
  indexes: site.indexes,
  read: async (path) => stored.get(path) ?? null,
};

const before = rendered.length;
const again = await renderSite({ contents, cache });
check('an unchanged drive renders nothing', again.rendered === 0, `${again.rendered} rendered`);
check('an unchanged drive does not call the exporter', rendered.length === before, `${rendered.length - before} extra render(s)`);
check('an unchanged drive writes nothing', again.files.length === 0, `${again.files.length} file(s)`);
check('an unchanged drive still names the whole site',
  again.paths.length === site.paths.length && again.paths.every((path) => site.paths.includes(path)),
  `${again.paths.length} vs ${site.paths.length}`);
check('reused pages are still offered for preview', again.pages.length === site.pages.length);

// One notebook edited: only that page, and the indexes that list it.
titles['map.ipynb'] = 'The Map, edited';
const third = await renderSite({ contents, cache: { ...cache, records: again.records, indexes: again.indexes } });
check('an edited notebook is re-rendered', third.rendered === 1, `${third.rendered} rendered`);
check('only the edited page and its index are written',
  third.files.filter((file) => file.path.startsWith('/wiki/')).map((file) => file.path).sort().join(',') ===
    '/wiki/index.html,/wiki/map.html',
  third.files.map((file) => file.path).join(' '));

// A renderer change invalidates every page, even with the sources untouched.
const bumped = await renderSite({
  contents,
  cache: { ...cache, renderer: 'a different renderer', records: third.records, indexes: third.indexes },
});
check('a changed renderer re-renders the site', bumped.rendered === 3, `${bumped.rendered} rendered`);

console.log(failures ? `${failures} failure(s)` : 'all checks passed');
process.exit(failures ? 1 : 0);
