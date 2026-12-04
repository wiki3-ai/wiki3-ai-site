/**
 * The site's own chrome: navigation, the sync badge, and the index pages.
 *
 * Notebook pages are rendered by the HTML exporter, which knows nothing about a
 * site. What a site adds is navigation around the document and a listing for
 * each directory, and both need the exporter's stylesheet so that a page and
 * the index that links to it do not look like two different sites.
 */

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * The template the exporter is asked to use for a published page.
 *
 * It extends the exporter's own document, so the cells and the stylesheet stay
 * the exporter's -- this only adds the site's navigation and its styles.
 */
export const SITE_TEMPLATE = `{% extends "base" %}
{% block extra_head %}
<style>{{ site_style }}</style>
<script src="/static/wiki_behavior.js" defer data-wiki3-external></script>
{% endblock %}
{% block before_notebook %}{{ nav_html }}{% endblock %}
`;

/** Site styles, applied after the exporter's stylesheet. */
export const SITE_STYLE = `
/* The bar the page is read under: identity and breadcrumbs on the left, actions on the
   right. Sticky, so the edit and publish actions are reachable from the middle of a long
   notebook, and full width, so it reads as chrome rather than as part of the document. */
.wiki-nav {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: nowrap;
  padding: 0.5rem 1rem;
  background: var(--page-bg);
  border-bottom: 1px solid var(--border-color);
  font-family: var(--font-family);
  font-size: 0.8125rem;
  line-height: 1.5;
}
.wiki-nav-left {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
}
.wiki-nav-right {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin-left: auto;
  overflow-x: auto;
  scrollbar-width: none;
}
.wiki-nav-right::-webkit-scrollbar { display: none; }

.wiki-nav a,
.wiki-nav button {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  padding: 0.2rem 0.65rem;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  background: var(--subtle-bg);
  color: var(--text-color);
  font: inherit;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}
.wiki-nav button { appearance: none; -webkit-appearance: none; }
.wiki-nav a:hover,
.wiki-nav button:hover {
  border-color: var(--link-color);
  background: var(--page-bg);
}
.wiki-nav a:focus-visible,
.wiki-nav button:focus-visible {
  outline: 2px solid var(--link-color);
  outline-offset: 2px;
}
.wiki-nav .wiki-home {
  border-color: transparent;
  background: none;
  font-weight: 600;
  padding-left: 0;
}
.wiki-nav .wiki-sep { color: var(--muted-color); }
.wiki-nav .wiki-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
  font-size: 0.9375rem;
  color: var(--text-color);
}

.wiki-list {
  list-style: none;
  margin: 0 auto;
  padding: 0;
  max-width: 992px;
}
.wiki-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.5rem 0.75rem;
  border-bottom: 1px solid var(--border-color);
}
.wiki-row:last-child { border-bottom: none; }
.wiki-name { flex: 1; min-width: 0; }
.wiki-name a { color: var(--link-color); text-decoration: none; }
.wiki-name a:hover { text-decoration: underline; }
.wiki-actions { display: flex; gap: 0.35rem; }
.wiki-action-button {
  font: inherit;
  font-size: 0.75rem;
  color: var(--text-color);
  border: 1px solid var(--border-color);
  background: var(--subtle-bg);
  border-radius: 4px;
  padding: 0.1rem 0.5rem;
  text-decoration: none;
}
.wiki-action-button:hover { border-color: var(--link-color); }
.wiki-intro {
  margin: 1.5rem auto 1rem;
  max-width: 992px;
  padding: 0 1rem;
  font-size: 1.5rem;
}
`;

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
export function navHtml(options: {
  title?: string;
  crumbs?: Crumb[];
  actions?: Action[];
  publishPath?: string;
}): string {
  const crumbs = (options.crumbs ?? [])
    .map(
      (crumb, index) =>
        `${index ? '<span class="wiki-sep" aria-hidden="true">/</span>' : ''}` +
        `<a href="${escapeHtml(crumb.href)}">${escapeHtml(crumb.name)}</a>`,
    )
    .join('');

  const actions = (options.actions ?? [])
    .map((action) => {
      const target = action.download
        ? ' download aria-label="Download" title="Download"'
        : ' target="_blank" rel="noopener noreferrer"';
      return `<a href="${escapeHtml(action.href)}"${target}>${escapeHtml(action.label)}</a>`;
    })
    .join('');

  const publish = options.publishPath
    ? `<button type="button" data-publish="${escapeHtml(options.publishPath)}"` +
      ` aria-label="Publish this site" title="Publish this site">publish</button>`
    : '';

  const title = options.title
    ? `<span class="wiki-title" title="${escapeHtml(options.title)}">${escapeHtml(options.title)}</span>`
    : '';

  return (
    `<nav class="wiki-nav" aria-label="Site">` +
    `<span class="wiki-nav-left">` +
    `<a class="wiki-home" href="/wiki/index.html">wiki</a>` +
    (crumbs ? `<span class="wiki-sep" aria-hidden="true">/</span>${crumbs}` : '') +
    (title ? `<span class="wiki-sep" aria-hidden="true">/</span>${title}` : '') +
    `</span>` +
    `<span class="wiki-nav-right">${actions}${publish}</span>` +
    `</nav>`
  );
}

/**
 * A page that is not a notebook -- a directory index.
 *
 * It reuses the exporter's stylesheet so that walking from an index into a
 * notebook does not change the look of the page.
 */
export function indexDocument(options: {
  title: string;
  style: string;
  nav: string;
  body: string;
}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(options.title)}</title>
<style>
${options.style}
${SITE_STYLE}
</style>
<script src="/static/wiki_behavior.js" defer data-wiki3-external></script>
</head>
<body>
${options.nav}
${options.body}
</body>
</html>
`;
}

/**
 * A page stripped of what cannot load from a `blob:` URL, for the preview.
 */
export function asPreview(html: string): string {
  return html
    .split('\n')
    .filter((line) => !line.includes('data-wiki3-external'))
    .join('\n');
}
