/**
 * A notebook as a page, in JupyterLab's own shape.
 *
 * The markup here is the DOM JupyterLab builds for a notebook: `jp-Cell`, an input area
 * with its `In [n]:` prompt, an output area with `Out[n]:`. That is deliberate. The
 * stylesheet the page carries is the app's own (see `app-css.ts`), and it only knows how
 * to style those classes -- so using them is what makes a published page look like the
 * notebook rather than like a second interpretation of it.
 *
 * Rendered outputs come from the app's rendermime; code input is tokenised with the
 * grammar the editor already ships. Nothing here can execute a cell: there is no kernel,
 * no session and no model, only the JSON that was saved.
 */
import { highlightCode } from './highlight';
export const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const joinText = (text) => Array.isArray(text) ? text.join('') : text || '';
/** Preference order for an output's MIME bundle: HTML first, images next, text last. */
export function pickMimeType(data) {
    const preferred = [
        'text/html',
        'image/svg+xml',
        'image/png',
        'image/jpeg',
        'text/latex',
        'text/markdown',
        'application/json',
        'text/plain',
    ];
    return preferred.find((mimeType) => data[mimeType] !== undefined) ?? null;
}
/** The class a rendered output gets, so the theme styles it like it was a notebook. */
function outputClass(mimeType) {
    if (mimeType === 'text/html' || mimeType === 'text/markdown')
        return 'jp-RenderedHTMLCommon';
    if (mimeType === 'text/latex')
        return 'jp-RenderedHTMLCommon jp-RenderedLatex';
    if (mimeType === 'application/json')
        return 'jp-RenderedJSON';
    if (mimeType.startsWith('image/'))
        return 'jp-RenderedImage';
    return 'jp-RenderedText';
}
const prompt = (label, count) => `${label}&nbsp;[${count ? String(count) : '&nbsp;'}]:`;
/**
 * One output, in JupyterLab's output-area markup.
 *
 * Text (streams and tracebacks) goes through rendermime's text renderer rather than being
 * escaped here, because that is what turns ANSI colour codes into the spans the theme
 * already has rules for -- a `print("\033[31mred")` should be red on the page.
 */
async function outputHtml(output, render, count) {
    if (output.output_type === 'stream') {
        const text = joinText(output.text);
        const html = (await render('text/plain', { 'text/plain': text }, false)) ?? `<pre>${escapeHtml(text)}</pre>`;
        return `<div class="jp-OutputArea-child"><div class="jp-OutputPrompt jp-OutputArea-prompt"></div><div class="jp-OutputArea-output jp-RenderedText" data-mime-type="text/plain">${html}</div></div>`;
    }
    if (output.output_type === 'error') {
        const trace = (output.traceback || []).join('\n') || `${output.ename}: ${output.evalue}`;
        const html = (await render('text/plain', { 'text/plain': trace }, false)) ?? `<pre>${escapeHtml(trace)}</pre>`;
        return `<div class="jp-OutputArea-child"><div class="jp-OutputPrompt jp-OutputArea-prompt"></div><div class="jp-OutputArea-output jp-RenderedText jp-mod-error" data-mime-type="text/plain">${html}</div></div>`;
    }
    const data = (output.data || {});
    const mimeType = pickMimeType(data);
    if (!mimeType) {
        // A widget or another interactive bundle: there is nothing to serialise, but the
        // reader should see that the notebook had something there.
        const [first] = Object.keys(data);
        return first
            ? `<div class="jp-OutputArea-child"><div class="jp-OutputPrompt jp-OutputArea-prompt"></div><div class="jp-OutputArea-output jp-RenderedText" data-mime-type="${escapeHtml(first)}"><em>[${escapeHtml(first)} output]</em></div></div>`
            : null;
    }
    // HTML goes through as it was produced: a map or a chart is already the markup the
    // author meant to publish, and a sanitiser drops exactly the parts that make a notebook
    // worth reading. This is the trust the notebook had when it was run.
    if (mimeType === 'text/html') {
        return `<div class="jp-OutputArea-child"><div class="jp-OutputPrompt jp-OutputArea-prompt"></div><div class="jp-OutputArea-output jp-RenderedHTMLCommon" data-mime-type="text/html">${joinText(data[mimeType])}</div></div>`;
    }
    const html = await render(mimeType, data, false);
    const body = html
        ? html
        : `<em>[${escapeHtml(mimeType)} output]</em>`;
    return `<div class="jp-OutputArea-child"><div class="jp-OutputPrompt jp-OutputArea-prompt">${output.output_type === 'execute_result' ? prompt('Out', count) : ''}</div><div class="jp-OutputArea-output ${outputClass(mimeType)}" data-mime-type="${escapeHtml(mimeType)}">${body}</div></div>`;
}
/** Cells to HTML. Pure: the caller supplies the rendermime-backed renderer. */
export async function cellsToHtml(cells, render, options = {}) {
    const parts = [];
    for (const cell of cells) {
        if (cell.type === 'markdown') {
            const html = await render('text/markdown', { 'text/markdown': cell.source }, false);
            parts.push(`<div class="jp-Cell jp-MarkdownCell"><div class="jp-Cell-inputWrapper"><div class="jp-InputArea jp-Cell-inputArea">` +
                `<div class="jp-RenderedHTMLCommon jp-RenderedMarkdown jp-MarkdownOutput">${html ?? escapeHtml(cell.source)}</div>` +
                `</div></div></div>`);
            continue;
        }
        if (cell.type !== 'code')
            continue;
        const input = `<div class="jp-Cell-inputWrapper"><div class="jp-InputArea jp-Cell-inputArea">` +
            `<div class="jp-InputPrompt jp-InputArea-prompt">${prompt('In', cell.execution_count)}</div>` +
            `<div class="jp-InputArea-editor jp-Editor"><pre class="jp-CodeMirrorEditor"><code>${highlightCode(cell.source, options.language)}</code></pre></div>` +
            `</div></div>`;
        const outputs = [];
        for (const output of cell.outputs || []) {
            const html = await outputHtml(output, render, cell.execution_count);
            if (html)
                outputs.push(html);
        }
        const outputArea = outputs.length
            ? `<div class="jp-Cell-outputWrapper"><div class="jp-OutputArea">${outputs.join('')}</div></div>`
            : '';
        parts.push(`<div class="jp-Cell jp-CodeCell">${input}${outputArea}</div>`);
    }
    return parts.join('\n');
}
/**
 * Stop remote images from holding the page's load event open.
 *
 * A notebook that emits a map or a gallery emits dozens of remote images, and a page is
 * not "loaded" until every one has arrived; one slow host leaves the tab spinning. It has
 * to go in twice: once for markup, and once inside the escaped payload of an `srcdoc`
 * iframe, which is how folium, plotly and ipywidgets output arrives.
 */
export function deferImages(markup) {
    return markup
        .replace(/<img (?![^>]{0,200}\bloading=)/g, '<img loading="lazy" decoding="async" ')
        .replace(/&lt;img (?![^>]{0,200}\bloading=)/g, '&lt;img loading=&quot;lazy&quot; decoding=&quot;async&quot; ');
}
/**
 * Layout for the notebook itself: cells, prompts, output areas, syntax colours.
 *
 * Shared by the exported document and the site's pages, because they show the same thing;
 * only the chrome around it differs.
 */
export const NOTEBOOK_LAYOUT_CSS = `.jp-Cell{margin:0;padding:4px 0}
.jp-InputArea{display:flex;flex-direction:row;align-items:flex-start}
.jp-InputArea-prompt{flex:0 0 auto;min-width:4.5em;text-align:right;padding:.5rem .5rem 0 0;
font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--jp-ui-font-color2,#5a6b63)}
.jp-InputArea-editor{flex:1 1 auto;min-width:0}
.jp-InputArea-editor pre{margin:0;padding:.5rem .75rem;overflow-x:auto;border-radius:4px;
background:var(--jp-cell-editor-background,#f7f7f7);border:1px solid var(--jp-border-color2,#d6ded8)}
.jp-InputArea-editor code{font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre}
.jp-OutputArea{display:flex;flex-direction:column}
.jp-OutputArea-child{display:flex;flex-direction:row;align-items:flex-start}
.jp-OutputArea-prompt{flex:0 0 auto;min-width:4.5em;text-align:right;padding:.25rem .5rem 0 0;
font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--jp-ui-font-color2,#5a6b63)}
.jp-OutputArea-output{flex:1 1 auto;min-width:0;overflow-x:auto}
.jp-OutputArea-output pre{margin:.25rem 0;padding:.5rem .75rem;background:var(--jp-cell-editor-background,#f7f7f7);
border-radius:4px;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;overflow-x:auto}
.jp-OutputArea-output img{max-width:100%;height:auto}
.jp-RenderedText.jp-mod-error{color:var(--jp-error-color1,#a11)}
.jp-RenderedHTMLCommon h1,.jp-RenderedHTMLCommon h2,.jp-RenderedHTMLCommon h3,.jp-RenderedHTMLCommon h4{line-height:1.25;margin:1em 0 .5em}
.jp-RenderedHTMLCommon p{margin:.6em 0}
.jp-RenderedHTMLCommon a{color:var(--jp-content-link-color,#176b4a)}
.jp-RenderedHTMLCommon table{border-collapse:collapse;margin:1rem 0}
.jp-RenderedHTMLCommon th,.jp-RenderedHTMLCommon td{border:1px solid var(--jp-border-color2,#d6ded8);padding:.3rem .6rem;text-align:left}
.jp-RenderedHTMLCommon blockquote{margin:1rem 0;padding-left:1rem;border-left:3px solid var(--jp-border-color2,#d6ded8);color:var(--jp-ui-font-color2,#5a6b63)}
.jp-RenderedHTMLCommon code{background:var(--jp-cell-editor-background,#f4f7f5);padding:.1rem .3rem;border-radius:3px;
font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em}
.jp-RenderedHTMLCommon pre code{background:none;padding:0}
.tok-keyword,.tok-modifier,.tok-operatorKeyword{color:var(--jp-mirror-editor-keyword-color,#008000);font-weight:600}
.tok-string,.tok-string2,.tok-special{color:var(--jp-mirror-editor-string-color,#ba2121)}
.tok-number,.tok-bool,.tok-atom,.tok-null,.tok-self{color:var(--jp-mirror-editor-number-color,#080)}
.tok-comment,.tok-lineComment,.tok-blockComment{color:var(--jp-mirror-editor-comment-color,#408080);font-style:italic}
.tok-typeName,.tok-className,.tok-namespace,.tok-macroName,.tok-labelName{color:var(--jp-mirror-editor-type-color,#B00040)}
.tok-function,.tok-definition,.tok-variableName2{color:var(--jp-mirror-editor-def-color,#0000ff)}
.tok-propertyName,.tok-attributeName{color:var(--jp-mirror-editor-variable-2-color,#05a)}
.tok-operator,.tok-punctuation,.tok-bracket{color:var(--jp-mirror-editor-operator-color,#666)}
.tok-variableName,.tok-local{color:var(--jp-mirror-editor-variable-color,#000)}
.tok-invalid{color:var(--jp-error-color1,#a11)}
@media (max-width:520px){.jp-InputArea-prompt,.jp-OutputArea-prompt{min-width:2.75em}}
`;
/** The chrome around a page of the site: toolbar, breadcrumbs, index rows. */
export const PAGE_CSS = `:root{color-scheme:light dark}
body{margin:0;background:var(--jp-layout-color0,#fff);color:var(--jp-ui-font-color1,#1f2328)}
.jp-Button,.jp-Button:visited{display:inline-flex;align-items:center;justify-content:center;gap:.25rem;
padding:.25rem .75rem;border-radius:4px;border:1px solid var(--jp-border-color2,#d6ded8);
background:var(--jp-layout-color2,#f4f7f5);color:inherit;text-decoration:none;
font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer}
.jp-Button:hover,.jp-Button:focus{border-color:var(--jp-brand-color1,#176b4a);text-decoration:none}
button.jp-Button{appearance:none;-webkit-appearance:none}
.wiki-toolbar{position:sticky;top:0;z-index:1000;display:flex;align-items:center;justify-content:space-between;
gap:1rem;padding:.75rem 1rem;background:var(--jp-layout-color1,#fff);
border-bottom:1px solid var(--jp-border-color2,#d6ded8)}
.wiki-toolbar-left{display:flex;align-items:center;gap:.75rem;min-width:0}
.wiki-toolbar-title{font-weight:600;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wiki-toolbar-actions{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}
.wiki-breadcrumbs{display:flex;align-items:center;gap:.25rem;flex-wrap:wrap}
.wiki-breadcrumb-sep{color:var(--jp-ui-font-color2,#5a6b63);margin:0 .125rem}
.wiki-main{max-width:960px;margin:0 auto;padding:1rem 1.5rem 3rem;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
.wiki-list{list-style:none;margin:0;padding:0}
.wiki-row{display:grid;grid-template-columns:auto 1fr;gap:1rem;align-items:center;
padding:.5rem 0;border-bottom:1px solid var(--jp-border-color2,#d6ded8)}
.wiki-name a{color:var(--jp-content-link-color,#176b4a);text-decoration:none;word-break:break-all}
.wiki-name a:hover{text-decoration:underline}
.wiki-actions{display:inline-flex;flex-wrap:wrap;gap:.35rem;align-items:center}
footer.source{max-width:960px;margin:0 auto;padding:0 1.5rem 3rem;color:var(--jp-ui-font-color2,#5a6b63);
font-size:.85rem;text-align:center}
.wiki-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;
clip:rect(0,0,0,0);border:0}
@media (max-width:520px){.wiki-row{grid-template-columns:1fr;gap:.5rem}}
`;
/**
 * A page of the site.
 *
 * The stylesheet is inline: a page has to survive being opened from a `blob:` URL during a
 * preview, and it should look the same there as it does served.
 */
export function sitePage(options) {
    const { title, body, base, breadcrumbs = [], actions = [], publishPath, source, appCss = '' } = options;
    const crumbs = breadcrumbs
        .map((crumb, index) => `${index ? '<span class="wiki-breadcrumb-sep" aria-hidden="true">/</span>' : ''}` +
        `<a class="jp-Button" href="${escapeHtml(crumb.href)}">${escapeHtml(crumb.name)}</a>`)
        .join('');
    const buttons = actions
        .map((action) => {
        const target = action.download
            ? ' download aria-label="Download" title="Download"'
            : ' target="_blank" rel="noopener noreferrer"';
        return `<a class="jp-Button" href="${escapeHtml(action.href)}"${target}>${escapeHtml(action.label)}</a>`;
    })
        .join('');
    const publish = publishPath
        ? `<button type="button" class="jp-Button wiki-publish-button" data-publish="${escapeHtml(publishPath)}"` +
            ` aria-label="Publish this site" title="Publish this site">publish</button>`
        : '';
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${appCss}
${NOTEBOOK_LAYOUT_CSS}
${PAGE_CSS}
</style>
</head>
<body class="jp-Notebook jp-mod-light" data-jp-theme-light="true" data-jp-theme-name="JupyterLab Light">
<div class="wiki-toolbar" role="toolbar" aria-label="Notebook actions">
<div class="wiki-toolbar-left">
<a class="jp-Button" href="/wiki/index.html">home</a>
${crumbs ? `<nav class="wiki-breadcrumbs" aria-label="Breadcrumb">${crumbs}</nav>` : ''}
<span class="wiki-toolbar-title" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
</div>
<div class="wiki-toolbar-actions" role="group" aria-label="File actions">${buttons}${publish}</div>
</div>
<main class="wiki-main">
${deferImages(body)}
${source ? `<footer class="source">Rendered from <code>${escapeHtml(source)}</code></footer>` : ''}
</main>
<div id="wiki-share-status" class="wiki-sr-only" aria-live="polite"></div>
<script data-wiki3-external src="${escapeHtml(base)}/static/wiki_behavior.js"></script>
</body>
</html>
`;
}
/**
 * The same page with its external references removed.
 *
 * A preview is opened from a `blob:` URL, so a link to the site's behaviour script would
 * resolve against the blob and load nothing. Everything the page needs to be read -- the
 * content and its CSS -- is already inline.
 */
export function asPreview(html) {
    return html
        .split('\n')
        .filter((line) => !line.includes('data-wiki3-external'))
        .join('\n');
}
//# sourceMappingURL=notebook-html.js.map