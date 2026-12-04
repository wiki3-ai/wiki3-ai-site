/**
 * The site's own chrome: navigation, the sync badge, and the index pages.
 *
 * Notebook pages are rendered by the HTML exporter, which knows nothing about a
 * site. What a site adds is navigation around the document and a listing for
 * each directory, and both need the exporter's stylesheet so that a page and
 * the index that links to it do not look like two different sites.
 */
export declare function escapeHtml(value: unknown): string;
/**
 * The template the exporter is asked to use for a published page.
 *
 * It extends the exporter's own document, so the cells and the stylesheet stay
 * the exporter's -- this only adds the site's navigation and its styles.
 */
export declare const SITE_TEMPLATE = "{% extends \"base\" %}\n{% block extra_head %}\n<style>{{ site_style }}</style>\n{% endblock %}\n{% block before_notebook %}{{ nav_html }}{% endblock %}\n";
/** Site styles, applied after the exporter's stylesheet. */
export declare const SITE_STYLE = "\n.wiki-nav {\n  display: flex;\n  align-items: center;\n  gap: 0.5em;\n  flex-wrap: wrap;\n  margin: 0 auto 1.5em;\n  padding: 0 0.5em 0.75em;\n  max-width: 992px;\n  font-size: 0.875rem;\n  border-bottom: 1px solid var(--border-color);\n}\n.wiki-nav a, .wiki-nav button {\n  font: inherit;\n  color: var(--link-color);\n  background: none;\n  border: 1px solid transparent;\n  border-radius: 4px;\n  padding: 0.15em 0.5em;\n  text-decoration: none;\n  cursor: pointer;\n}\n.wiki-nav a:hover, .wiki-nav button:hover {\n  background: var(--subtle-bg);\n  border-color: var(--border-color);\n}\n.wiki-nav .wiki-home { font-weight: 600; }\n.wiki-nav .wiki-actions { margin-left: auto; display: flex; gap: 0.25em; }\n.wiki-nav .wiki-sep { color: var(--muted-color); }\n\n.wiki-list {\n  list-style: none;\n  margin: 0 auto;\n  padding: 0;\n  max-width: 992px;\n}\n.wiki-row {\n  display: flex;\n  align-items: center;\n  gap: 0.75em;\n  padding: 0.5em 0.75em;\n  border-bottom: 1px solid var(--border-color);\n}\n.wiki-row:last-child { border-bottom: none; }\n.wiki-name { flex: 1; min-width: 0; }\n.wiki-name a { color: var(--link-color); text-decoration: none; }\n.wiki-name a:hover { text-decoration: underline; }\n.wiki-actions { display: flex; gap: 0.25em; }\n.wiki-action-button {\n  font: inherit;\n  font-size: 0.8rem;\n  color: var(--muted-color);\n  border: 1px solid var(--border-color);\n  border-radius: 4px;\n  padding: 0.1em 0.5em;\n  text-decoration: none;\n}\n.wiki-action-button:hover { background: var(--subtle-bg); }\n.wiki-intro {\n  margin: 0 auto 1.5em;\n  max-width: 992px;\n  padding: 0 0.5em;\n  color: var(--muted-color);\n}\n";
export interface Crumb {
    name: string;
    href: string;
}
export interface Action {
    label: string;
    href: string;
    download?: boolean;
}
/** The navigation bar: breadcrumbs on the left, per-page actions on the right. */
export declare function navHtml(options: {
    crumbs?: Crumb[];
    actions?: Action[];
    publishPath?: string;
}): string;
/**
 * A page that is not a notebook -- a directory index.
 *
 * It reuses the exporter's stylesheet so that walking from an index into a
 * notebook does not change the look of the page.
 */
export declare function indexDocument(options: {
    title: string;
    style: string;
    nav: string;
    body: string;
}): string;
/**
 * A page stripped of what cannot load from a `blob:` URL, for the preview.
 */
export declare function asPreview(html: string): string;
//# sourceMappingURL=site-chrome.d.ts.map