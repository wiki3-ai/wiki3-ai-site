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
    outputs?: Array<{
        output_type: string;
        data?: Record<string, unknown>;
        text?: string | string[];
        ename?: string;
        evalue?: string;
        traceback?: string[];
    }>;
}
/** Renders markdown or a MIME bundle to an HTML string. Supplied by the extension. */
export type Renderer = (mimeType: string, data: Record<string, unknown>, trusted: boolean) => Promise<string | null>;
/** Cells to HTML. Pure: the caller supplies the rendermime-backed renderer. */
export declare function cellsToHtml(cells: CellSource[], render: Renderer): Promise<string>;
/** Preference order for an output's MIME bundle: HTML first, images next, text last. */
export declare function pickMimeType(data: Record<string, unknown>): string | null;
/** The standalone page: one small stylesheet, no external requests. */
export declare function wrapHtml({ title, body, source }: {
    title: string;
    body: string;
    source?: string;
}): string;
/**
 * The stylesheet the exported page links to. It covers the classes JupyterLab's
 * renderers emit that matter for reading: headings, tables, code, images and ANSI
 * output. Deliberately small — not all of JupyterLab's theme.
 */
export declare const NOTEBOOK_CSS = ":root{color-scheme:light dark;--fg:#1f2328;--muted:#5a6b63;--line:#d6ded8;--code-bg:#f4f7f5;--accent:#176b4a}\n*{box-sizing:border-box}\nbody{margin:0;background:#fff;color:var(--fg);font:16px/1.6 system-ui,-apple-system,\"Segoe UI\",sans-serif}\n.notebook{max-width:52rem;margin:0 auto;padding:2rem 1.25rem 4rem}\n.cell{margin:1.5rem 0}\n.cell.code{border-left:3px solid var(--line);padding-left:1rem}\npre{margin:.5rem 0;padding:.75rem 1rem;overflow-x:auto;background:var(--code-bg);border-radius:6px;font-size:.9rem;line-height:1.45}\npre code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}\n.output img{max-width:100%;height:auto}\n.output.unsupported{color:var(--muted);font-style:italic}\n.jp-RenderedHTMLCommon h1,.jp-RenderedHTMLCommon h2,.jp-RenderedHTMLCommon h3{line-height:1.25;margin:1.2em 0 .5em}\n.jp-RenderedHTMLCommon a{color:var(--accent)}\n.jp-RenderedHTMLCommon table{border-collapse:collapse;margin:1rem 0}\n.jp-RenderedHTMLCommon th,.jp-RenderedHTMLCommon td{border:1px solid var(--line);padding:.35rem .6rem;text-align:left}\n.jp-RenderedHTMLCommon blockquote{margin:1rem 0;padding-left:1rem;border-left:3px solid var(--line);color:var(--muted)}\n.jp-RenderedHTMLCommon code{background:var(--code-bg);padding:.1rem .3rem;border-radius:4px}\n.jp-RenderedHTMLCommon pre code{background:none;padding:0}\n.jp-RenderedText pre{background:var(--code-bg)}\n/* ANSI foreground colours, the subset stdout/stderr actually uses. */\n.ansi-red-fg{color:#a03030}.ansi-green-fg{color:#176b4a}.ansi-yellow-fg{color:#8a6d1f}\n.ansi-blue-fg{color:#2b5c8a}.ansi-magenta-fg{color:#7a3d7a}.ansi-cyan-fg{color:#1f6f6f}\n.ansi-white-fg{color:#4a4a4a}.ansi-black-fg{color:#1f2328}\nfooter.source{margin-top:3rem;color:var(--muted);font-size:.85rem;text-align:center}\n";
//# sourceMappingURL=notebook-html.d.ts.map