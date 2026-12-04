// Node check of the compiled exporter: lib/notebook-html.js is ESM without imports, but
// this package is CommonJS-flavoured, so the module is evaluated from a data: URL.
//
//   npm run build:ts && node test/notebook-html.mjs

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'lib', 'notebook-html.js'), 'utf8');
const mod = await import(`data:text/javascript,${encodeURIComponent(source)}`);

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  ' + detail}`);
  if (!ok) failures++;
};

// A stand-in for rendermime: records what was asked for, returns predictable HTML.
const seen = [];
const render = async (mimeType, data, trusted) => {
  seen.push([mimeType, trusted]);
  if (mimeType === 'text/plain') return `<pre>${data['text/plain']}</pre>`;
  if (mimeType === 'image/png') return `<img src="data:image/png;base64,AAA">`;
  if (mimeType === 'text/markdown') return `<p>${data['text/markdown']}</p>`;
  return null; // behaves like an interactive/widget output with nothing to serialise
};

const cells = [
  { type: 'markdown', source: '# Title' },
  {
    type: 'code',
    source: 'print("hi")',
    outputs: [
      { output_type: 'stream', text: ['hi\n'] },
      { output_type: 'error', ename: 'ValueError', evalue: 'bad', traceback: ['Traceback', 'ValueError: bad'] },
      { output_type: 'display_data', data: { 'text/plain': '3' } },
      { output_type: 'display_data', data: { 'image/png': 'AAA' } },
      { output_type: 'display_data', data: { 'application/vnd.jupyter.widget-view+json': { model_id: 'x' } } },
      { output_type: 'execute_result', data: { 'text/html': '<b>7</b>' } },
    ],
  },
  { type: 'raw', source: 'ignored' },
];

const html = await mod.cellsToHtml(cells, render);

check('markdown cells render through rendermime', html.includes('<p># Title</p>'), html.slice(0, 80));
check('code input is escaped and shown', html.includes('<code>print(&quot;hi&quot;)</code>'), '');
check('stream output is kept', html.includes('hi\n') && html.includes('class="output stream"'));
check('tracebacks are rendered as errors', html.includes('ValueError: bad') && html.includes('class="output error"'));
check('text/plain output renders', html.includes('<pre>3</pre>'));
check('images render inline', html.includes('data:image/png;base64,AAA'));
check('unsupported mime types are labelled', html.includes('[application/vnd.jupyter.widget-view+json output]'),
  html.includes('unsupported') ? 'labelled' : 'missing');
check('raw cells are skipped', !html.includes('ignored'));
check('nothing is rendered as trusted', seen.every(([, trusted]) => trusted === false), JSON.stringify(seen));

check('mime preference: html over png', mod.pickMimeType({ 'image/png': 'a', 'text/html': '<b>' }) === 'text/html');
check('mime preference: png over text', mod.pickMimeType({ 'text/plain': 'a', 'image/png': 'a' }) === 'image/png');
check('mime preference: nothing known', mod.pickMimeType({ 'application/vnd.jupyter.widget-view+json': {} }) === null);

const page = mod.wrapHtml({ title: 'A <b>title</b>', body: '<p>hi</p>', source: 'notes/one.ipynb' });
check('page is a document linking the stylesheet', page.startsWith('<!doctype html>') && page.includes('/notebook.css'));
check('page escapes the title', page.includes('A &lt;b&gt;title&lt;/b&gt;'), page.match(/<title>.*<\/title>/)?.[0]);
check('page names its source', page.includes('notes/one.ipynb'));
check('stylesheet covers the classes renderers emit', /jp-RenderedHTMLCommon/.test(mod.NOTEBOOK_CSS) && /ansi-red-fg/.test(mod.NOTEBOOK_CSS));

console.log(failures ? `${failures} failure(s)` : 'all checks passed');
process.exit(failures ? 1 : 0);
