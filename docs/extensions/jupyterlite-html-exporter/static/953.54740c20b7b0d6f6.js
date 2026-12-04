"use strict";(self.rspackChunkjupyterlite_html_exporter=self.rspackChunkjupyterlite_html_exporter||[]).push([[953],{40704(e,r,t){t.d(r,{HTMLExporter:()=>V});var o,n=t(16248),l=t(80757),a=t(21013),i=t.n(a),d=t(36896),c=t(47741),s=t(31822),m=t.n(s),u=t(98811),p=t.n(u),g=t(88872),h=t.n(g),f=t(54302),b=t.n(f),k=t(57253),w=t.n(k),x=t(1461),v=t.n(x),y=t(42568),_=t.n(y),z=t(75067),j=t(89726),$=t(2721),A=t(4642),M=t(95581),C=t(33967),S=t(49052),D=t(60272),F=t(15857),H=t(46143);let N={themes:{light:"vitesse-light",dark:"vitesse-dark"}},T={ipython:"python",ipython3:"python",py:"python",python3:"python",js:"javascript",node:"javascript",nodejs:"javascript",sh:"bash",shell:"bash",zsh:"bash",console:"bash",rscript:"r"};function E(e){return Array.isArray(e)?e.join(""):e}function L(e){return e.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")}function O(e,r,t,o=N){try{return e.codeToHtml(r,{lang:t,...o})}catch(e){return console.warn("Could not highlight source, rendering it plain",e),`<pre class="shiki"><code>${L(r)}</code></pre>`}}async function G(e,r){return String(await e.process(r))}let R=`
/* Shiki is asked for two themes, so every token carries both colours in
   custom properties and the scheme decides which one wins. Without these
   rules the code blocks are unstyled, because the light colours are applied
   inline while the dark ones are only ever declared as variables. */
@media (prefers-color-scheme: dark) {
  .shiki,
  .shiki span {
    color: var(--shiki-dark) !important;
    background-color: var(--shiki-dark-bg) !important;
    font-style: var(--shiki-dark-font-style) !important;
    font-weight: var(--shiki-dark-font-weight) !important;
    text-decoration: var(--shiki-dark-text-decoration) !important;
  }
}

.shiki,
.cell-markdown pre {
  margin: 0;
  padding: 0.6em 0.8em;
  overflow-x: auto;
  border-radius: 4px;
  font-family: var(--mono-font-family);
  font-size: 0.9em;
  line-height: 1.45;
  tab-size: 4;
}

.shiki code,
.cell-markdown pre code {
  font-family: inherit;
  font-size: inherit;
  background: none;
  padding: 0;
}

.cell {
  display: grid;
  grid-column: left / right;
  min-width: 0;
}

/* Markdown cells are a document in their own right, so they need the
   typography that a notebook normally inherits from the editor theme. */
.cell-markdown {
  min-width: 0;
  overflow-wrap: break-word;
}

.cell-markdown > :first-child {
  margin-top: 0;
}

.cell-markdown > :last-child {
  margin-bottom: 0;
}

.cell-markdown h1,
.cell-markdown h2,
.cell-markdown h3,
.cell-markdown h4,
.cell-markdown h5,
.cell-markdown h6 {
  margin: 1.4em 0 0.6em;
  line-height: 1.3;
  font-weight: 600;
}

.cell-markdown h1 {
  font-size: 1.7em;
  padding-bottom: 0.25em;
  border-bottom: 1px solid var(--border-color);
}

.cell-markdown h2 {
  font-size: 1.4em;
  padding-bottom: 0.2em;
  border-bottom: 1px solid var(--border-color);
}

.cell-markdown h3 {
  font-size: 1.2em;
}

.cell-markdown p,
.cell-markdown li {
  line-height: var(--line-height);
}

.cell-markdown a {
  color: var(--link-color);
}

.cell-markdown img,
.cell-markdown svg {
  max-width: 100%;
  height: auto;
}

.cell-markdown table {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  border-collapse: collapse;
  margin: 1em 0;
}

.cell-markdown th,
.cell-markdown td {
  border: 1px solid var(--border-color);
  padding: 0.35em 0.7em;
  text-align: left;
}

.cell-markdown th {
  background: var(--subtle-bg);
  font-weight: 600;
}

.cell-markdown blockquote {
  margin: 1em 0;
  padding: 0.1em 0 0.1em 1em;
  border-left: 3px solid var(--border-color);
  color: var(--muted-color);
}

.cell-markdown hr {
  border: none;
  border-top: 1px solid var(--border-color);
  margin: 1.5em 0;
}

.cell-markdown code {
  font-family: var(--mono-font-family);
  font-size: 0.9em;
  background: var(--subtle-bg);
  padding: 0.12em 0.32em;
  border-radius: 3px;
}

.cell-markdown pre {
  background: var(--code-bg);
}

/* MathJax emits an SVG at a fixed size; let wide equations scroll instead of
   overflowing the page. */
mjx-container[jax="SVG"] {
  max-width: 100%;
}

mjx-container[jax="SVG"][display="true"] {
  overflow-x: auto;
  overflow-y: hidden;
  padding: 0.2em 0;
}

.cell-markdown,
.cell-raw {
  grid-column: cell / right-gutter;
}

.cell-code {
  grid-template-columns: subgrid;

  & .execution-count {
    grid-column: left-gutter;

    padding: 0.5em 0.5em;
    font-family: monospace;
    text-align: right;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;

    color: var(--execution-count-color);
  }

  & .input-area {
    display: grid;
    grid-column: left / right;
    grid-template-columns: subgrid;

    padding-bottom: 0.5em;

    & .input-source {
      overflow-x: auto;
      border: 1px solid var(--border-color);
      border-radius: 4px;
      grid-column: cell / right-gutter;
    }
  }

  & .output-area {
    display: grid;
    grid-template-columns: subgrid;
    grid-column: left / right;

    & .output-collection {
      grid-column: cell / right-gutter;
      overflow-x: auto;
    }
  }
}

.output pre {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
}
.stream-error {
  background-color: var(--error-color-bg);
}
.notebook {
  display: grid;
  row-gap: 1em;

  /*   Default mode \xc3\x83\xc2\xa2\xc3\x82\xc2\x80\xc3\x82\xc2\x94 maximise content, no margins */
  grid-template-columns:
    [left left-gutter] var(--gutter-width)
    [cell] 1fr [right-gutter] var(--gutter-width) [right-spacer right];

  @media (min-width: 768px) {
    --nb-cell-size: 768px;

    /*   Margin mode \xc3\x83\xc2\xa2\xc3\x82\xc2\x80\xc3\x82\xc2\x94 shrink margins between breakpoints */
    grid-template-columns:
      [left] 1fr [left-gutter] var(--gutter-width)
      [cell] calc(var(--nb-cell-size) - 2 * var(--gutter-width))
      [right-gutter] var(--gutter-width) [right-spacer] 1fr [right];
  }
  @media (min-width: 992px) {
    --nb-cell-size: 992px;
  }
  @media (min-width: 1200px) {
    --nb-cell-size: 1200px;
  }
}
body {
  margin: 0;
  padding: 1.5em 0 4em;
  font-size: var(--font-size);
  font-family: var(--font-family);
  line-height: var(--line-height);
  color: var(--text-color);
  background: var(--page-bg);
}
:root {
  /*   Out [10] */
  --gutter-width: 8em;
  --line-height: 1.5;
  /* Colors */
  --page-bg: #ffffff;
  --text-color: #1a1a1a;
  --muted-color: #5b5b5b;
  --border-color: #d6d6d6;
  --subtle-bg: #f4f4f4;
  --code-bg: #f4f4f4;
  --link-color: #1a5fb4;
  --error-background: #ffdddd;
  --error-color-bg: #ffdddd;
  --execution-count-color: #616161;
  /* Fonts */
  --font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
  --mono-font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --font-size: 14px;
}
@media (prefers-color-scheme: dark) {
  :root {
    --page-bg: #1b1b1f;
    --text-color: #dedede;
    --muted-color: #a1a1a6;
    --border-color: #3a3a40;
    --subtle-bg: #26262b;
    --code-bg: #26262b;
    --link-color: #7aa7ff;
    --error-background: #4a1f1f;
    --error-color-bg: #4a1f1f;
    --execution-count-color: #9a9a9f;
  }
}
`;(o||(o={})).renderNotebook=async function(e,r,t={}){let o,a,d,s;await (0,l.Ay)();let u=(0,$.gX)({themes:[H.A,F.A],langs:[M.A,C.A,D.A,S.A],engine:(0,A.l)()}),g=function(e,r=N){return(0,z.unified)().use(p()).use(b()).use(_()).use(w(),{allowDangerousHtml:!0}).use(h()).use(v()).use(j.t,e,r).use(m())}(u,N),f=(o=e.metadata,s=T[d=String(a=o?.kernelspec?.language??o?.language_info?.name??"python").toLowerCase()]??d,u.getLoadedLanguages().includes(s)?s:(console.warn(`No syntax highlighting grammar for '${a}' (resolved to '${s}'); rendering as plain text.`),"text")),k=new l.OH,x=new Map,y=new Map;for(let r of e.cells??[]){let e=E(r.source??"");"code"===r.cell_type?x.set(e,O(u,e,f,N)):"markdown"===r.cell_type&&y.set(e,await G(g,e))}k.addFilter("render_code",e=>{let r=E(e);return x.get(r)??O(u,r,f,N)}),k.addFilter("render_markdown",e=>{let r=E(e),t=y.get(r);return void 0!==t?t:`<pre>${L(r)}</pre>`}),k.addFilter("render_output",e=>{let r=function e(r){let t={};for(let[o,n]of r.entries())n instanceof Map?t[o]=e(n):t[o]=n;return t}(e);if((0,n.isExecuteResult)(r)||(0,n.isDisplayData)(r)){let e=c.pK.createPreferredRenderer(Object.keys(r.data));if(void 0===e){let e=r.data["text/plain"];return void 0===e?"":`<pre class="output-plain">${L(E(e))}</pre>`}return e(r.data,r.metadata)}if((0,n.isError)(r)){let e=r.traceback.join("\n");return`<pre class="output-error stream-error">${L(e)}</pre>`}if((0,n.isStream)(r)){let e=E(r.text);return`<pre class="output-stream stream-${r.name}">${i()(e)}</pre>`}return""}),k.addFilter("ensure_str",E);let V=new Map,q=r.template||"base";for(let{name:e,source:t}of(V.set("index",`{% extends "${q}" %}`),V.set("base",'<!doctype html>\n<html lang="en">\n{% block head %}\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1">\n{% block title %}<title>{{ page_title }}</title>{% endblock %}\n{% block style %}\n<style>\n{{ page_style }}\n</style>\n{% endblock %}\n{% block extra_head %}{% endblock %}\n</head>\n{% endblock %}\n\n{% block body %}\n<body>\n{% block before_notebook %}{% endblock %}\n<div class="notebook">\n{% for cell in notebook.cells or [] %}\n{% block cell %}\n<div class="cell cell-{{ cell.cell_type }}">\n{% if cell.cell_type == "code" %}\n{% block code_cell %}\n<div class="input-area">\n<span class="execution-count">In [{{ cell.execution_count or " "}}]</span>\n<div class="input-source">\n{{ cell.source | ensure_str | render_code }}\n</div>\n</div>\n{% if cell.outputs %}\n<div class="output-area">\n<span class="execution-count">Out [{{ cell.execution_count or " "}}]</span>\n\n<div class="output-collection">\n{% for output in cell.outputs %}\n<div class="output">{{ output | render_output }}</div>\n{% endfor %}\n</div>\n</div>\n{% endif %}\n{% endblock %}\n{% elif cell.cell_type == "markdown" %}\n{% block markdown_cell %}\n{{ cell.source | ensure_str | render_markdown }}\n{% endblock %}\n{% elif cell.cell_type == "raw" %}\n{% block raw_cell %}\n{{ cell.source | ensure_str }}\n{% endblock %}\n{% endif %}\n</div>\n{% endblock %}\n{% endfor %}\n</div>\n{% block after_notebook %}{% endblock %}\n</body>\n{% endblock %}\n</html>\n\n'),r.templates))V.set(e,t);for(let[e,r]of V.entries())k.addTemplate(e,r);return k.renderTemplate("index",{page_title:function(e,r="Notebook"){for(let r of e.cells??[])if("markdown"===r.cell_type)for(let e of E(r.source??"").split("\n")){let r=e.trim();if(r.startsWith("#")){let e=r.replace(/^#+\s*/,"").trim();if(e)return e}}return r}(e),notebook:e,page_style:R,...t})},o.renderNotebook;class V{mimeType="text/html";async export(e,r){let t=e.content,n=d.p.current,l=await o.renderNotebook(t,n),a=r.replace(/\.ipynb$/,".html");this.triggerDownload(l,this.mimeType,a)}triggerDownload(e,r,t){let o=document.createElement("a");o.href=`data:${r};charset=utf-8,${encodeURIComponent(e)}`,o.download=t,document.body.appendChild(o),o.click(),document.body.removeChild(o)}}}}]);