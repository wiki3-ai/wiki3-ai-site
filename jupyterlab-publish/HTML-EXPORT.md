# HTML export, and the one renderer behind it

How a notebook becomes an HTML page in this site, what JupyterLite gives us to build that on,
and what is still missing compared with nbconvert.

Everything below was checked against this repository's build (JupyterLite 0.8.7, JupyterLab
4.6.x) and against a running app.

---

## 1. The seam: `INbConvertExporters`

`jupyterlite/jupyterlite#1625` added, in 0.7:

- `LiteNbConvertManager` — an `NbConvert.IManager` that does not POST to a server. It reads
  from the contents manager and asks an exporter to produce the file.
- `INbConvertExporters` — the registry an extension registers a format into
  (`register(name, exporter)`; it is a `Map.set`, so the *last* plugin to activate wins).
- Built-in exporters: **Notebook (ipynb)** and **Executable Script**. No HTML, no PDF.

### The contract

An exporter is two things: a `mimeType` and `export(model, path)`. That is all
`LiteNbConvertManager` uses, so anything else — templates, settings, a highlighter — is the
exporter's own business.

## 2. Where the renderer lives

The renderer is the fork at `vendor/jupyterlite-html-exporter`
(`github.com/wiki3-ai/jupyterlite-html-exporter`, from `2i2c-org`'s original). It is a
submodule, installed editable:

```bash
pip install -e ./vendor/jupyterlite-html-exporter
```

It is deliberately **not** a PyPI dependency. A release would install a second, different
renderer and `jupyter lite build` would ship that one instead, which is exactly how pages
have silently changed appearance before.

Its pipeline is `remark` → `rehype` (+ raw, MathJax, Shiki) → `rehype-stringify`, assembled
into a document by a `minijinja` template (`src/template.html.j2`). The template emits
JupyterLab's own class names (`jp-Cell`, `jp-InputArea`, `jp-RenderedHTMLCommon`, …), so the
page is styled by JupyterLab's stylesheets rather than by anything written here. All three
are shipped by the addon and were taken from the nbconvert-era build, in this order:

| file | what it is |
|---|---|
| `/static/wiki.css` | the toolbar and index styling from the addon's own page template |
| `/static/jupyterlab-pygments.css` | JupyterLab's Pygments stylesheet: the code block's fill |
| `/static/jupyterlab.css` | JupyterLab's component CSS, as nbconvert inlined it |

The theme *variables* for each colour scheme are linked from
`/build/themes/@jupyterlab/theme-{light,dark}-extension/index.css`, scoped by media query.
A site links all of these; a standalone export inlines them, so the file carries its own
styling.

### What was fixed in the fork

The published exporter produced pages with **no syntax highlighting at all** — real markup,
unhighlighted code, Python cells labelled `language-markdown`. Three causes:

1. **`processSync` cannot run Shiki.** `@shikijs/rehype` and `rehype-mathjax` are
   asynchronous, and the cell filters were synchronous, so those steps were dropped without
   an error. Cells are now rendered *before* templating (`await processor.process(...)`) and
   the filters are lookups into a map. Their signatures are unchanged, so custom templates
   keep working.
2. **Code cells went through Markdown.** A cell containing a fence, `#` or `-` was
   reinterpreted. Code now goes straight to `highlighter.codeToHtml()`, and the language is
   resolved from `kernelspec.language` then `language_info.name`, through an alias table,
   falling back to plain text when no grammar is bundled — rather than throwing.
3. **No Shiki stylesheet.** Two themes were requested, so tokens carried light colours
   inline and dark ones in `--shiki-dark`, and the page had nothing to choose between them.
   Shiki is now asked for **one** theme (`light-plus`, the closest bundled palette to the
   Pygments one nbconvert used), which needs no CSS at all. The muted `vitesse` default made
   code look washed out beside JupyterLab's own typography.

Also fixed: an unrenderable output no longer aborts the whole page (it falls back to
`text/plain`, then to nothing); error tracebacks are escaped instead of asking Shiki for a
grammar it does not ship; the `<head>` has `charset`, viewport, `lang` and a title taken from
the notebook's first heading.

### Extension points

- `settings.template` — the name of the template the document `extends` (default `base`).
- `settings.templates` — extra template sources; a name matching an existing one replaces it.
- `renderNotebook(notebook, settings, variables)` — extra variables for the template.
- Template blocks: `head`, `title`, `style`, `extra_head`, `body`, `before_notebook`,
  `cell`, `code_cell`, `markdown_cell`, `raw_cell`, `after_notebook`.

## 3. One renderer, two entry points

There is one implementation, used twice:

- **Export** — the plugin registers `HTML` into `INbConvertExporters`; the file is produced
  from the same `renderNotebook`.
- **Publish** — `src/renderer.ts` in `@wiki3-ai/jupyterlab-publish` loads
  `extensions/@wiki3-ai/jupyterlab-publish/render/renderer.js`, built from the fork's
  `src/standalone.ts` by `npm run build:renderer` (esbuild, ESM, minified, plus the minijinja
  `.wasm` it fetches at run time).

The publisher passes `template: 'wiki3-site'`, a template that extends the exporter's own and
adds nothing but a navigation bar, so a published page and a downloaded page are the same
markup. Rendering goes through `renderSite`, which keeps the incremental behaviour described
in `browser-origin/WIKI3-SITE.md`.

What this replaced, and why it had to go: `notebook-html.ts` (a second cell renderer
building `jp-Cell` DOM by hand), `highlight.ts` (Lezer instead of Shiki) and `app-css.ts`
(scraping the running theme's CSS variables). Two renderers meant two answers to "what does
this notebook look like".

The renderer is loaded lazily and only by the authoring app. A published page never
loads it: the page is finished HTML. What a published page *does* load is the site's one
enhancement, `/static/wiki_behavior.js`, which makes the publish button open the lab. It
is marked `data-wiki3-external` so the preview drops it, and the page reads correctly
without it. An exported file carries no script at all.

## 4. Verifying it

```bash
(cd vendor/jupyterlite-html-exporter && npx tsc --noEmit)   # the fork
(cd jupyterlab-publish && npm run test)                    # the site builder
(cd jupyterlab-publish && npm run build:prod)              # the bundle + renderer.js
```

In a running lab, the renderer can be exercised directly:

```js
const mod = await import('/extensions/@wiki3-ai/jupyterlab-publish/render/renderer.js');
const nb = await (await fetch('/files/map.ipynb')).json();
const html = await mod.renderNotebook(nb, { templates: [] });
```

`files/map.ipynb` should give ~540 KB, 11 `<pre class="shiki">` blocks, ~3000 token spans,
2 `mjx-container` elements, and **0** `<script>` tags. Before the fixes above the same call
produced `shikiPre: 0` and `language-markdown`.

## 5. What nbconvert still does better

Worth knowing before claiming parity:

- **A complete page stylesheet.** Our stylesheet is ~6 KB of hand-written CSS; nbconvert's
  template brings a full theme (typography, tables, print rules, MathJax sizing).
- **MathJax output at build time.** We do this too (`rehype-mathjax` → SVG), so this one is
  now covered.
- **Rich output coverage.** nbconvert has renderers for many MIME types; ours is
  HTML / images / `text/plain`, and rank-ordered (`text/html` 100, image 50, text 5).
  Anything else falls back to plain text.
- **`reveal` and `lab` templates.** Not implemented; there is one document shape.

## 6. Forking further

`vendor/jupyterlite-html-exporter` is a normal JupyterLab extension project:
`pnpm install`, `pnpm build:prod`, `jupyter labextension build`. Two notes from doing this
here:

- `npm install` can time out; `corepack enable` and `pnpm` work.
- `esbuild` does not rewrite `new URL('*.wasm', import.meta.url)`. When bundling
  `src/standalone.ts`, copy `node_modules/minijinja-js/dist/web/minijinja_js_bg.wasm` next to
  the bundle (see `build:renderer` in `jupyterlab-publish/package.json`), or the module
  fetches an HTML 404 page and fails with
  `WebAssembly.instantiate(): expected magic word`.
