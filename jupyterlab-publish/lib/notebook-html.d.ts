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
/** The subset of a saved cell this module reads. */
export interface CellSource {
    type: string;
    source: string;
    execution_count?: number | null;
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
export declare const escapeHtml: (value: string) => string;
/** Preference order for an output's MIME bundle: HTML first, images next, text last. */
export declare function pickMimeType(data: Record<string, unknown>): string | null;
export interface CellsToHtmlOptions {
    /** Kernel language of the notebook, for tokenising code cells. */
    language?: string;
}
/** Cells to HTML. Pure: the caller supplies the rendermime-backed renderer. */
export declare function cellsToHtml(cells: CellSource[], render: Renderer, options?: CellsToHtmlOptions): Promise<string>;
/**
 * Stop remote images from holding the page's load event open.
 *
 * A notebook that emits a map or a gallery emits dozens of remote images, and a page is
 * not "loaded" until every one has arrived; one slow host leaves the tab spinning. It has
 * to go in twice: once for markup, and once inside the escaped payload of an `srcdoc`
 * iframe, which is how folium, plotly and ipywidgets output arrives.
 */
export declare function deferImages(markup: string): string;
export interface PageAction {
    label: string;
    href: string;
    /** A download is a file to take away; everything else opens the editor. */
    download?: boolean;
}
export interface SitePageOptions {
    title: string;
    /** The rendered cells, already HTML. */
    body: string;
    /** Origin of the site the page belongs to, e.g. `https://wiki3.ai`. */
    base: string;
    breadcrumbs?: Array<{
        name: string;
        href: string;
    }>;
    actions?: PageAction[];
    /** Where this page lives; the Publish button hands it back to the editor. */
    publishPath?: string;
    source?: string;
    /** The app's own CSS, from `app-css.ts`. */
    appCss?: string;
}
/**
 * Layout for the notebook itself: cells, prompts, output areas, syntax colours.
 *
 * Shared by the exported document and the site's pages, because they show the same thing;
 * only the chrome around it differs.
 */
export declare const NOTEBOOK_LAYOUT_CSS = ".jp-Cell{margin:0;padding:4px 0}\n.jp-InputArea{display:flex;flex-direction:row;align-items:flex-start}\n.jp-InputArea-prompt{flex:0 0 auto;min-width:4.5em;text-align:right;padding:.5rem .5rem 0 0;\nfont:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--jp-ui-font-color2,#5a6b63)}\n.jp-InputArea-editor{flex:1 1 auto;min-width:0}\n.jp-InputArea-editor pre{margin:0;padding:.5rem .75rem;overflow-x:auto;border-radius:4px;\nbackground:var(--jp-cell-editor-background,#f7f7f7);border:1px solid var(--jp-border-color2,#d6ded8)}\n.jp-InputArea-editor code{font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre}\n.jp-OutputArea{display:flex;flex-direction:column}\n.jp-OutputArea-child{display:flex;flex-direction:row;align-items:flex-start}\n.jp-OutputArea-prompt{flex:0 0 auto;min-width:4.5em;text-align:right;padding:.25rem .5rem 0 0;\nfont:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--jp-ui-font-color2,#5a6b63)}\n.jp-OutputArea-output{flex:1 1 auto;min-width:0;overflow-x:auto}\n.jp-OutputArea-output pre{margin:.25rem 0;padding:.5rem .75rem;background:var(--jp-cell-editor-background,#f7f7f7);\nborder-radius:4px;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;overflow-x:auto}\n.jp-OutputArea-output img{max-width:100%;height:auto}\n.jp-RenderedText.jp-mod-error{color:var(--jp-error-color1,#a11)}\n.jp-RenderedHTMLCommon h1,.jp-RenderedHTMLCommon h2,.jp-RenderedHTMLCommon h3,.jp-RenderedHTMLCommon h4{line-height:1.25;margin:1em 0 .5em}\n.jp-RenderedHTMLCommon p{margin:.6em 0}\n.jp-RenderedHTMLCommon a{color:var(--jp-content-link-color,#176b4a)}\n.jp-RenderedHTMLCommon table{border-collapse:collapse;margin:1rem 0}\n.jp-RenderedHTMLCommon th,.jp-RenderedHTMLCommon td{border:1px solid var(--jp-border-color2,#d6ded8);padding:.3rem .6rem;text-align:left}\n.jp-RenderedHTMLCommon blockquote{margin:1rem 0;padding-left:1rem;border-left:3px solid var(--jp-border-color2,#d6ded8);color:var(--jp-ui-font-color2,#5a6b63)}\n.jp-RenderedHTMLCommon code{background:var(--jp-cell-editor-background,#f4f7f5);padding:.1rem .3rem;border-radius:3px;\nfont-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.9em}\n.jp-RenderedHTMLCommon pre code{background:none;padding:0}\n.tok-keyword,.tok-modifier,.tok-operatorKeyword{color:var(--jp-mirror-editor-keyword-color,#008000);font-weight:600}\n.tok-string,.tok-string2,.tok-special{color:var(--jp-mirror-editor-string-color,#ba2121)}\n.tok-number,.tok-bool,.tok-atom,.tok-null,.tok-self{color:var(--jp-mirror-editor-number-color,#080)}\n.tok-comment,.tok-lineComment,.tok-blockComment{color:var(--jp-mirror-editor-comment-color,#408080);font-style:italic}\n.tok-typeName,.tok-className,.tok-namespace,.tok-macroName,.tok-labelName{color:var(--jp-mirror-editor-type-color,#B00040)}\n.tok-function,.tok-definition,.tok-variableName2{color:var(--jp-mirror-editor-def-color,#0000ff)}\n.tok-propertyName,.tok-attributeName{color:var(--jp-mirror-editor-variable-2-color,#05a)}\n.tok-operator,.tok-punctuation,.tok-bracket{color:var(--jp-mirror-editor-operator-color,#666)}\n.tok-variableName,.tok-local{color:var(--jp-mirror-editor-variable-color,#000)}\n.tok-invalid{color:var(--jp-error-color1,#a11)}\n@media (max-width:520px){.jp-InputArea-prompt,.jp-OutputArea-prompt{min-width:2.75em}}\n";
/** The chrome around a page of the site: toolbar, breadcrumbs, index rows. */
export declare const PAGE_CSS = ":root{color-scheme:light dark}\nbody{margin:0;background:var(--jp-layout-color0,#fff);color:var(--jp-ui-font-color1,#1f2328)}\n.jp-Button,.jp-Button:visited{display:inline-flex;align-items:center;justify-content:center;gap:.25rem;\npadding:.25rem .75rem;border-radius:4px;border:1px solid var(--jp-border-color2,#d6ded8);\nbackground:var(--jp-layout-color2,#f4f7f5);color:inherit;text-decoration:none;\nfont:14px/1.4 system-ui,-apple-system,\"Segoe UI\",sans-serif;cursor:pointer}\n.jp-Button:hover,.jp-Button:focus{border-color:var(--jp-brand-color1,#176b4a);text-decoration:none}\nbutton.jp-Button{appearance:none;-webkit-appearance:none}\n.wiki-toolbar{position:sticky;top:0;z-index:1000;display:flex;align-items:center;justify-content:space-between;\ngap:1rem;padding:.75rem 1rem;background:var(--jp-layout-color1,#fff);\nborder-bottom:1px solid var(--jp-border-color2,#d6ded8)}\n.wiki-toolbar-left{display:flex;align-items:center;gap:.75rem;min-width:0}\n.wiki-toolbar-title{font-weight:600;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.wiki-toolbar-actions{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}\n.wiki-breadcrumbs{display:flex;align-items:center;gap:.25rem;flex-wrap:wrap}\n.wiki-breadcrumb-sep{color:var(--jp-ui-font-color2,#5a6b63);margin:0 .125rem}\n.wiki-main{max-width:960px;margin:0 auto;padding:1rem 1.5rem 3rem;font:16px/1.6 system-ui,-apple-system,\"Segoe UI\",sans-serif}\n.wiki-list{list-style:none;margin:0;padding:0}\n.wiki-row{display:grid;grid-template-columns:auto 1fr;gap:1rem;align-items:center;\npadding:.5rem 0;border-bottom:1px solid var(--jp-border-color2,#d6ded8)}\n.wiki-name a{color:var(--jp-content-link-color,#176b4a);text-decoration:none;word-break:break-all}\n.wiki-name a:hover{text-decoration:underline}\n.wiki-actions{display:inline-flex;flex-wrap:wrap;gap:.35rem;align-items:center}\nfooter.source{max-width:960px;margin:0 auto;padding:0 1.5rem 3rem;color:var(--jp-ui-font-color2,#5a6b63);\nfont-size:.85rem;text-align:center}\n.wiki-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;\nclip:rect(0,0,0,0);border:0}\n@media (max-width:520px){.wiki-row{grid-template-columns:1fr;gap:.5rem}}\n";
/**
 * A page of the site.
 *
 * The stylesheet is inline: a page has to survive being opened from a `blob:` URL during a
 * preview, and it should look the same there as it does served.
 */
export declare function sitePage(options: SitePageOptions): string;
/**
 * The same page with its external references removed.
 *
 * A preview is opened from a `blob:` URL, so a link to the site's behaviour script would
 * resolve against the blob and load nothing. Everything the page needs to be read -- the
 * content and its CSS -- is already inline.
 */
export declare function asPreview(html: string): string;
//# sourceMappingURL=notebook-html.d.ts.map