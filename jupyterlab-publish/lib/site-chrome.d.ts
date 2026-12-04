/**
 * The site's own chrome: the toolbar over a page, and the directory indexes.
 *
 * Nothing here is a design. The toolbar's CSS and class names are copied verbatim from
 * the pages this site already published (the last nbconvert build, `docs/wiki/map.html`),
 * and everything else on a page comes from JupyterLab's stylesheet, which the renderer
 * links. Additions are limited to the index listing, which nbconvert never made.
 */
import type { Stylesheet } from './site-theme';
export declare function escapeHtml(value: unknown): string;
/**
 * The template the exporter is asked to use for a published page.
 *
 * It extends the exporter's own document, so the cells and the stylesheets stay the
 * exporter's -- this only adds the toolbar, the behaviour that makes its buttons work,
 * and the content width the pages have always had. The script is marked as external so a
 * preview can drop it.
 */
export declare const SITE_TEMPLATE = "{% extends \"base\" %}\n{% block extra_head %}\n<script src=\"/static/wiki_behavior.js\" defer data-wiki3-external></script>\n{% endblock %}\n{% block before_notebook %}{{ nav_html }}{% endblock %}\n";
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
    stylesheets: Stylesheet[];
    nav: string;
    body: string;
}): string;
/**
 * A page stripped of what cannot load from a `blob:` URL, for the preview.
 */
export declare function asPreview(html: string): string;
//# sourceMappingURL=site-chrome.d.ts.map