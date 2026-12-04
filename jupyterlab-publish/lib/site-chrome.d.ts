/**
 * The site's own chrome: the toolbar over a page, and the directory indexes.
 *
 * Nothing here is a design. The toolbar's CSS and class names are copied verbatim from
 * the pages this site already published (the last nbconvert build, `docs/wiki/map.html`),
 * and everything else on a page comes from JupyterLab's stylesheet, which the renderer
 * links. Additions are limited to the index listing, which nbconvert never made.
 */
export declare function escapeHtml(value: unknown): string;
/**
 * The template the exporter is asked to use for a published page.
 *
 * It extends the exporter's own document, so the cells and the stylesheet stay the
 * exporter's -- this only adds the toolbar and the behaviour that makes its buttons
 * work. The script is marked as external so a preview can drop it.
 */
export declare const SITE_TEMPLATE = "{% extends \"base\" %}\n{% block extra_head %}\n<style>{{ site_style }}</style>\n<script src=\"/static/wiki_behavior.js\" defer data-wiki3-external></script>\n{% endblock %}\n{% block before_notebook %}{{ nav_html }}{% endblock %}\n";
export declare const SITE_STYLE = "\n    .jp-Button, .jp-Button:visited {\n      display: inline-flex;\n      align-items: center;\n      justify-content: center;\n      gap: 0.25rem;\n      padding: 0.25rem 0.75rem;\n      border-radius: 4px;\n      border: 1px solid var(--jp-border-color2);\n      background: var(--jp-layout-color2);\n      color: inherit;\n      text-decoration: none;\n      font-size: var(--jp-ui-font-size1, 14px);\n      line-height: 1.4;\n      cursor: pointer;\n    }\n    .jp-Button:hover,\n    .jp-Button:focus {\n      border-color: var(--jp-brand-color1);\n      text-decoration: none;\n    }\n    .jp-Button:focus-visible {\n      outline: 2px solid var(--jp-brand-color1);\n      outline-offset: 2px;\n    }\n    button.jp-Button {\n      appearance: none;\n      -webkit-appearance: none;\n    }\n    body.jp-mod-light,\n    body.jp-mod-dark {\n      background: var(--jp-layout-color0);\n      color: var(--jp-ui-font-color1);\n    }\n    .wiki-toolbar {\n      position: sticky;\n      top: 0;\n      z-index: 1000;\n      display: flex;\n      align-items: center;\n      justify-content: space-between;\n      gap: 1rem;\n      padding: 0.75rem 1rem;\n      background: var(--jp-layout-color1);\n      border-bottom: 1px solid var(--jp-border-color2);\n    }\n    .wiki-toolbar-left {\n      display: flex;\n      align-items: center;\n      gap: 0.75rem;\n      min-width: 0;\n    }\n    .wiki-toolbar-title {\n      font-weight: 600;\n      font-size: var(--jp-ui-font-size2, 16px);\n      white-space: nowrap;\n      overflow: hidden;\n      text-overflow: ellipsis;\n    }\n    .wiki-toolbar-actions {\n      display: flex;\n      flex-wrap: wrap;\n      gap: 0.5rem;\n      align-items: center;\n    }\n    .wiki-main {\n      max-width: 960px;\n      margin: 0 auto;\n      padding: 1rem 1.5rem;\n    }\n    .wiki-breadcrumbs {\n      display: flex;\n      align-items: center;\n      gap: 0.25rem;\n      flex-wrap: wrap;\n    }\n    .wiki-breadcrumb-sep {\n      color: var(--jp-ui-font-color2);\n      margin: 0 0.125rem;\n    }\n    .wiki-breadcrumb-current {\n      font-weight: 600;\n    }\n    .wiki-share-success {\n      box-shadow: 0 0 0 2px var(--jp-success-color1);\n    }\n    .wiki-sr-only {\n      position: absolute;\n      width: 1px;\n      height: 1px;\n      padding: 0;\n      margin: -1px;\n      overflow: hidden;\n      clip: rect(0, 0, 0, 0);\n      border: 0;\n    }\n\n    .wiki-list {\n      list-style: none;\n      margin: 0;\n      padding: 0;\n    }\n    .wiki-row {\n      display: flex;\n      align-items: center;\n      gap: 0.75rem;\n      padding: 0.5rem 0;\n      border-bottom: 1px solid var(--jp-border-color2);\n    }\n    .wiki-row:last-child { border-bottom: none; }\n    .wiki-name { flex: 1; min-width: 0; }\n    .wiki-name a { color: var(--jp-content-link-color); text-decoration: none; }\n    .wiki-name a:hover { text-decoration: underline; }\n    .wiki-row-actions { display: flex; gap: 0.35rem; }\n    .wiki-row-actions .jp-Button {\n      padding: 0.1rem 0.5rem;\n      font-size: var(--jp-ui-font-size0, 12px);\n    }\n";
export interface Crumb {
    name: string;
    href: string;
}
export interface Action {
    label: string;
    href: string;
    download?: boolean;
}
/**
 * The toolbar: where you are on the left, what you can do on the right.
 *
 * `title` is the page's own heading, so the bar and the document agree.
 */
export declare function navHtml(options: {
    title?: string;
    crumbs?: Crumb[];
    actions?: Action[];
    publishPath?: string;
}): string;
/**
 * A page that is not a notebook -- a directory index.
 *
 * It links the same theme stylesheet as a notebook page, so walking from an index into a
 * notebook does not change the look of the page.
 */
export declare function indexDocument(options: {
    title: string;
    themeHref: string;
    nav: string;
    body: string;
}): string;
/**
 * A page stripped of what cannot load from a `blob:` URL, for the preview.
 */
export declare function asPreview(html: string): string;
//# sourceMappingURL=site-chrome.d.ts.map