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
export declare const SITE_TEMPLATE = "{% extends \"base\" %}\n{% block extra_head %}\n<style>{{ site_style }}</style>\n<script src=\"/static/wiki_behavior.js\" defer data-wiki3-external></script>\n{% endblock %}\n{% block before_notebook %}{{ nav_html }}{% endblock %}\n";
/** Site styles, applied after the exporter's stylesheet. */
export declare const SITE_STYLE = "\n/* The bar the page is read under: identity and breadcrumbs on the left, actions on the\n   right. Sticky, so the edit and publish actions are reachable from the middle of a long\n   notebook, and full width, so it reads as chrome rather than as part of the document. */\n.wiki-nav {\n  position: sticky;\n  top: 0;\n  z-index: 10;\n  display: flex;\n  align-items: center;\n  gap: 0.5rem;\n  flex-wrap: nowrap;\n  padding: 0.5rem 1rem;\n  background: var(--page-bg);\n  border-bottom: 1px solid var(--border-color);\n  font-family: var(--font-family);\n  font-size: 0.8125rem;\n  line-height: 1.5;\n}\n.wiki-nav-left {\n  display: flex;\n  align-items: center;\n  gap: 0.4rem;\n  min-width: 0;\n}\n.wiki-nav-right {\n  display: flex;\n  align-items: center;\n  gap: 0.4rem;\n  margin-left: auto;\n  overflow-x: auto;\n  scrollbar-width: none;\n}\n.wiki-nav-right::-webkit-scrollbar { display: none; }\n\n.wiki-nav a,\n.wiki-nav button {\n  display: inline-flex;\n  align-items: center;\n  flex: 0 0 auto;\n  padding: 0.2rem 0.65rem;\n  border-radius: 4px;\n  border: 1px solid var(--border-color);\n  background: var(--subtle-bg);\n  color: var(--text-color);\n  font: inherit;\n  text-decoration: none;\n  white-space: nowrap;\n  cursor: pointer;\n}\n.wiki-nav button { appearance: none; -webkit-appearance: none; }\n.wiki-nav a:hover,\n.wiki-nav button:hover {\n  border-color: var(--link-color);\n  background: var(--page-bg);\n}\n.wiki-nav a:focus-visible,\n.wiki-nav button:focus-visible {\n  outline: 2px solid var(--link-color);\n  outline-offset: 2px;\n}\n.wiki-nav .wiki-home {\n  border-color: transparent;\n  background: none;\n  font-weight: 600;\n  padding-left: 0;\n}\n.wiki-nav .wiki-sep { color: var(--muted-color); }\n.wiki-nav .wiki-title {\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n  font-weight: 600;\n  font-size: 0.9375rem;\n  color: var(--text-color);\n}\n\n.wiki-list {\n  list-style: none;\n  margin: 0 auto;\n  padding: 0;\n  max-width: 992px;\n}\n.wiki-row {\n  display: flex;\n  align-items: center;\n  gap: 0.75rem;\n  padding: 0.5rem 0.75rem;\n  border-bottom: 1px solid var(--border-color);\n}\n.wiki-row:last-child { border-bottom: none; }\n.wiki-name { flex: 1; min-width: 0; }\n.wiki-name a { color: var(--link-color); text-decoration: none; }\n.wiki-name a:hover { text-decoration: underline; }\n.wiki-actions { display: flex; gap: 0.35rem; }\n.wiki-action-button {\n  font: inherit;\n  font-size: 0.75rem;\n  color: var(--text-color);\n  border: 1px solid var(--border-color);\n  background: var(--subtle-bg);\n  border-radius: 4px;\n  padding: 0.1rem 0.5rem;\n  text-decoration: none;\n}\n.wiki-action-button:hover { border-color: var(--link-color); }\n.wiki-intro {\n  margin: 1.5rem auto 1rem;\n  max-width: 992px;\n  padding: 0 1rem;\n  font-size: 1.5rem;\n}\n";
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
 * The bar a page is read under: where you are on the left, what you can do on the
 * right. `title` is the page's own heading, so the bar and the document agree.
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