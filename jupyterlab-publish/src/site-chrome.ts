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
{% endblock %}
{% block before_notebook %}{{ nav_html }}{% endblock %}
`;

/** Site styles, applied after the exporter's stylesheet. */
export const SITE_STYLE = `
.wiki-nav {
  display: flex;
  align-items: center;
  gap: 0.5em;
  flex-wrap: wrap;
  margin: 0 auto 1.5em;
  padding: 0 0.5em 0.75em;
  max-width: 992px;
  font-size: 0.875rem;
  border-bottom: 1px solid var(--border-color);
}
.wiki-nav a, .wiki-nav button {
  font: inherit;
  color: var(--link-color);
  background: none;
  border: 1px solid transparent;
  border-radius: 4px;
  padding: 0.15em 0.5em;
  text-decoration: none;
  cursor: pointer;
}
.wiki-nav a:hover, .wiki-nav button:hover {
  background: var(--subtle-bg);
  border-color: var(--border-color);
}
.wiki-nav .wiki-home { font-weight: 600; }
.wiki-nav .wiki-actions { margin-left: auto; display: flex; gap: 0.25em; }
.wiki-nav .wiki-sep { color: var(--muted-color); }

.wiki-list {
  list-style: none;
  margin: 0 auto;
  padding: 0;
  max-width: 992px;
}
.wiki-row {
  display: flex;
  align-items: center;
  gap: 0.75em;
  padding: 0.5em 0.75em;
  border-bottom: 1px solid var(--border-color);
}
.wiki-row:last-child { border-bottom: none; }
.wiki-name { flex: 1; min-width: 0; }
.wiki-name a { color: var(--link-color); text-decoration: none; }
.wiki-name a:hover { text-decoration: underline; }
.wiki-actions { display: flex; gap: 0.25em; }
.wiki-action-button {
  font: inherit;
  font-size: 0.8rem;
  color: var(--muted-color);
  border: 1px solid var(--border-color);
  border-radius: 4px;
  padding: 0.1em 0.5em;
  text-decoration: none;
}
.wiki-action-button:hover { background: var(--subtle-bg); }
.wiki-intro {
  margin: 0 auto 1.5em;
  max-width: 992px;
  padding: 0 0.5em;
  color: var(--muted-color);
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

/** The navigation bar: breadcrumbs on the left, per-page actions on the right. */
export function navHtml(options: {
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

  return (
    `<nav class="wiki-nav" aria-label="Site">` +
    `<a class="wiki-home" href="/wiki/index.html">wiki</a>` +
    (crumbs ? `<span class="wiki-sep" aria-hidden="true">/</span>${crumbs}` : '') +
    `<span class="wiki-actions">${actions}${publish}</span>` +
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
