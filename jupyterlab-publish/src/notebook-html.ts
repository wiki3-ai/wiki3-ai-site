/**
 * Notebook -> static HTML, using JupyterLab's own renderers.
 *
 * The notebook is already rendered on screen by `@jupyterlab/rendermime`, so exporting
 * through the same rendermime gives the author what they see: outputs, MIME bundles,
 * markdown, ANSI colours, images as data URIs. Nothing is re-implemented and nothing
 * needs a server, which is what makes this work in JupyterLite.
 *
 * Widget outputs and interactive mime types do not survive serialisation; they are
 * replaced with a note so a reader is not silently shown an empty box.
 */

/** The subset of NotebookPanel this module needs, so it can be tested with a stub. */
export interface CellSource {
  type: string;
  source: string;
  outputs?: Array<{ output_type: string; data?: Record<string, unknown>; text?: string | string[]; ename?: string; evalue?: string; traceback?: string[] }>;
}

/** Renders markdown or a MIME bundle to an HTML string. Supplied by the extension. */
export type Renderer = (mimeType: string, data: Record<string, unknown>, trusted: boolean) => Promise<string | null>;

const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] as string));

const joinText = (text: string | string[] | undefined): string =>
  Array.isArray(text) ? text.join('') : text || '';

/** Cells to HTML. Pure: the caller supplies the rendermime-backed renderer. */
export async function cellsToHtml(cells: CellSource[], render: Renderer): Promise<string> {
  const parts: string[] = [];

  for (const cell of cells) {
    if (cell.type === 'markdown') {
      const html = await render('text/markdown', { 'text/markdown': cell.source }, false);
      parts.push(`<section class="cell markdown">${html ?? escapeHtml(cell.source)}</section>`);
      continue;
    }

    if (cell.type !== 'code') continue;

    parts.push(`<section class="cell code"><pre class="input"><code>${escapeHtml(cell.source)}</code></pre>`);

    for (const output of cell.outputs || []) {
      if (output.output_type === 'stream') {
        parts.push(`<pre class="output stream"><code>${escapeHtml(joinText(output.text))}</code></pre>`);
        continue;
      }
      if (output.output_type === 'error') {
        const trace = (output.traceback || []).join('\n');
        parts.push(`<pre class="output error"><code>${escapeHtml(trace || `${output.ename}: ${output.evalue}`)}</code></pre>`);
        continue;
      }

      const data = (output.data || {}) as Record<string, unknown>;
      const mimeType = pickMimeType(data);
      if (!mimeType) {
        // A widget or interactive bundle: nothing to serialise, but the reader should
        // see that the notebook had something here.
        const [first] = Object.keys(data);
        if (first) parts.push(`<div class="output unsupported">[${escapeHtml(first)} output]</div>`);
        continue;
      }

      const html = await render(mimeType, data, false);
      // A renderer that produced nothing is usually a widget or an interactive type.
      parts.push(html
        ? `<div class="output ${mimeType.replace(/[^a-z0-9]+/gi, '-')}">${html}</div>`
        : `<div class="output unsupported">[${escapeHtml(mimeType)} output]</div>`);
    }

    parts.push('</section>');
  }

  return parts.join('\n');
}

/** Preference order for an output's MIME bundle: HTML first, images next, text last. */
export function pickMimeType(data: Record<string, unknown>): string | null {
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

/** The standalone page: one small stylesheet, no external requests. */
export function wrapHtml({ title, body, source }: { title: string; body: string; source?: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="/notebook.css">
</head>
<body>
<main class="notebook">
${body}
</main>
${source ? `<footer class="source">Rendered from <code>${escapeHtml(source)}</code></footer>` : ''}
</body>
</html>
`;
}

/**
 * The stylesheet the exported page links to. It covers the classes JupyterLab's
 * renderers emit that matter for reading: headings, tables, code, images and ANSI
 * output. Deliberately small — not all of JupyterLab's theme.
 */
export const NOTEBOOK_CSS = `:root{color-scheme:light dark;--fg:#1f2328;--muted:#5a6b63;--line:#d6ded8;--code-bg:#f4f7f5;--accent:#176b4a}
*{box-sizing:border-box}
body{margin:0;background:#fff;color:var(--fg);font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
.notebook{max-width:52rem;margin:0 auto;padding:2rem 1.25rem 4rem}
.cell{margin:1.5rem 0}
.cell.code{border-left:3px solid var(--line);padding-left:1rem}
pre{margin:.5rem 0;padding:.75rem 1rem;overflow-x:auto;background:var(--code-bg);border-radius:6px;font-size:.9rem;line-height:1.45}
pre code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.output img{max-width:100%;height:auto}
.output.unsupported{color:var(--muted);font-style:italic}
.jp-RenderedHTMLCommon h1,.jp-RenderedHTMLCommon h2,.jp-RenderedHTMLCommon h3{line-height:1.25;margin:1.2em 0 .5em}
.jp-RenderedHTMLCommon a{color:var(--accent)}
.jp-RenderedHTMLCommon table{border-collapse:collapse;margin:1rem 0}
.jp-RenderedHTMLCommon th,.jp-RenderedHTMLCommon td{border:1px solid var(--line);padding:.35rem .6rem;text-align:left}
.jp-RenderedHTMLCommon blockquote{margin:1rem 0;padding-left:1rem;border-left:3px solid var(--line);color:var(--muted)}
.jp-RenderedHTMLCommon code{background:var(--code-bg);padding:.1rem .3rem;border-radius:4px}
.jp-RenderedHTMLCommon pre code{background:none;padding:0}
.jp-RenderedText pre{background:var(--code-bg)}
/* ANSI foreground colours, the subset stdout/stderr actually uses. */
.ansi-red-fg{color:#a03030}.ansi-green-fg{color:#176b4a}.ansi-yellow-fg{color:#8a6d1f}
.ansi-blue-fg{color:#2b5c8a}.ansi-magenta-fg{color:#7a3d7a}.ansi-cyan-fg{color:#1f6f6f}
.ansi-white-fg{color:#4a4a4a}.ansi-black-fg{color:#1f2328}
footer.source{margin-top:3rem;color:var(--muted);font-size:.85rem;text-align:center}
`;
