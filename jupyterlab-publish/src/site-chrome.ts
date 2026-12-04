/**
 * The site's own chrome: the toolbar over a page, and the directory indexes.
 *
 * Nothing here is a design. The toolbar's CSS and class names are copied verbatim from
 * the pages this site already published (the last nbconvert build, `docs/wiki/map.html`),
 * and everything else on a page comes from JupyterLab's stylesheet, which the renderer
 * links. Additions are limited to the index listing, which nbconvert never made.
 */

import type { Stylesheet } from './site-theme';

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
 * It extends the exporter's own document, so the cells and the stylesheets stay the
 * exporter's -- this only adds the toolbar, the behaviour that makes its buttons work,
 * and the content width the pages have always had. The script is marked as external so a
 * preview can drop it.
 */
export const SITE_TEMPLATE = `{% extends "base" %}
{% block extra_head %}
<script src="/static/wiki_behavior.js" defer data-wiki3-external></script>
{% endblock %}
{% block before_notebook %}{{ nav_html }}{% endblock %}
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
 * The toolbar: where you are on the left, what you can do on the right.
 *
 * `title` is the page's own heading, so the bar and the document agree.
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
        `${index ? '<span class="wiki-breadcrumb-sep" aria-hidden="true">/</span>' : ''}` +
        `<a class="jp-Button" href="${escapeHtml(crumb.href)}">${escapeHtml(crumb.name)}</a>`,
    )
    .join('');

  const actions = (options.actions ?? [])
    .map((action) => {
      const target = action.download
        ? ' download aria-label="Download" title="Download"'
        : ' target="_blank" rel="noopener noreferrer"';
      return `<a class="jp-Button" href="${escapeHtml(action.href)}"${target}>${escapeHtml(action.label)}</a>`;
    })
    .join('');

  const publish = options.publishPath
    ? `<button type="button" class="jp-Button" data-publish="${escapeHtml(options.publishPath)}"` +
      ` aria-label="Publish this site" title="Publish this site">publish</button>`
    : '';

  const title = options.title
    ? `<span class="wiki-toolbar-title" title="${escapeHtml(options.title)}">${escapeHtml(options.title)}</span>`
    : '';

  return (
    `<div class="wiki-toolbar" role="toolbar" aria-label="Wiki navigation">` +
    `<div class="wiki-toolbar-left">` +
    `<a class="jp-Button wiki-home" href="/">home</a>` +
    (crumbs ? `<nav class="wiki-breadcrumbs" aria-label="Breadcrumbs">${crumbs}</nav>` : '') +
    title +
    `</div>` +
    `<div class="wiki-toolbar-actions" role="group" aria-label="Global actions">${actions}${publish}</div>` +
    `</div>`
  );
}

/**
 * A page that is not a notebook -- a directory index.
 *
 * It links the same theme stylesheet as a notebook page, so walking from an index into a
 * notebook does not change the look of the page.
 */
export function indexDocument(options: {
  title: string;
  stylesheets: Stylesheet[];
  nav: string;
  body: string;
}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(options.title)}</title>
${options.stylesheets
    .map((sheet) => `<link rel="stylesheet" href="${escapeHtml(sheet.href)}"${sheet.media ? ` media="${escapeHtml(sheet.media)}"` : ''}>`)
    .join('\n')}
<script src="/static/wiki_behavior.js" defer data-wiki3-external></script>
</head>
<body class="jp-mod-light" data-jp-theme-light="true" data-jp-theme-name="JupyterLite Light">
${options.nav}
<main class="wiki-main">
${options.body}
</main>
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
