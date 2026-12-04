/**
 * The site's own chrome: the toolbar over a page, and the directory indexes.
 *
 * Nothing here is a design. The toolbar's CSS and class names are copied verbatim from
 * the pages this site already published (the last nbconvert build, `docs/wiki/map.html`),
 * and everything else on a page comes from JupyterLab's stylesheet, which the renderer
 * links. Additions are limited to the index listing, which nbconvert never made.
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
 * It extends the exporter's own document, so the cells and the stylesheet stay the
 * exporter's -- this only adds the toolbar and the behaviour that makes its buttons
 * work. The script is marked as external so a preview can drop it.
 */
export const SITE_TEMPLATE = `{% extends "base" %}
{% block extra_head %}
<style>{{ site_style }}</style>
<script src="/static/wiki_behavior.js" defer data-wiki3-external></script>
{% endblock %}
{% block before_notebook %}{{ nav_html }}{% endblock %}
`;

/**
 * The toolbar styles, from the nbconvert-era pages, unchanged.
 */
const TOOLBAR_STYLE = `
    .jp-Button, .jp-Button:visited {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.25rem;
      padding: 0.25rem 0.75rem;
      border-radius: 4px;
      border: 1px solid var(--jp-border-color2);
      background: var(--jp-layout-color2);
      color: inherit;
      text-decoration: none;
      font-size: var(--jp-ui-font-size1, 14px);
      line-height: 1.4;
      cursor: pointer;
    }
    .jp-Button:hover,
    .jp-Button:focus {
      border-color: var(--jp-brand-color1);
      text-decoration: none;
    }
    .jp-Button:focus-visible {
      outline: 2px solid var(--jp-brand-color1);
      outline-offset: 2px;
    }
    button.jp-Button {
      appearance: none;
      -webkit-appearance: none;
    }
    body.jp-mod-light,
    body.jp-mod-dark {
      background: var(--jp-layout-color0);
      color: var(--jp-ui-font-color1);
    }
    .wiki-toolbar {
      position: sticky;
      top: 0;
      z-index: 1000;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      padding: 0.75rem 1rem;
      background: var(--jp-layout-color1);
      border-bottom: 1px solid var(--jp-border-color2);
    }
    .wiki-toolbar-left {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      min-width: 0;
    }
    .wiki-toolbar-title {
      font-weight: 600;
      font-size: var(--jp-ui-font-size2, 16px);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .wiki-toolbar-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
    }
    .wiki-main {
      max-width: 960px;
      margin: 0 auto;
      padding: 1rem 1.5rem;
    }
    .wiki-breadcrumbs {
      display: flex;
      align-items: center;
      gap: 0.25rem;
      flex-wrap: wrap;
    }
    .wiki-breadcrumb-sep {
      color: var(--jp-ui-font-color2);
      margin: 0 0.125rem;
    }
    .wiki-breadcrumb-current {
      font-weight: 600;
    }
    .wiki-share-success {
      box-shadow: 0 0 0 2px var(--jp-success-color1);
    }
    .wiki-sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      border: 0;
    }
`;

/**
 * The index listing. nbconvert had no equivalent, so these rules are the one part of a
 * page that is not inherited -- kept in the theme's own variables so it still belongs.
 */
const LIST_STYLE = `
    .wiki-list {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .wiki-row {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.5rem 0;
      border-bottom: 1px solid var(--jp-border-color2);
    }
    .wiki-row:last-child { border-bottom: none; }
    .wiki-name { flex: 1; min-width: 0; }
    .wiki-name a { color: var(--jp-content-link-color); text-decoration: none; }
    .wiki-name a:hover { text-decoration: underline; }
    .wiki-row-actions { display: flex; gap: 0.35rem; }
    .wiki-row-actions .jp-Button {
      padding: 0.1rem 0.5rem;
      font-size: var(--jp-ui-font-size0, 12px);
    }
`;

export const SITE_STYLE = `${TOOLBAR_STYLE}${LIST_STYLE}`;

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
    `<div class="wiki-toolbar">` +
    `<div class="wiki-toolbar-left">` +
    `<a class="jp-Button" href="/wiki/index.html">wiki</a>` +
    (crumbs ? `<nav class="wiki-breadcrumbs" aria-label="Breadcrumbs">${crumbs}</nav>` : '') +
    title +
    `</div>` +
    `<div class="wiki-toolbar-actions">${actions}${publish}</div>` +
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
  themeHref: string;
  nav: string;
  body: string;
}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(options.title)}</title>
<link rel="stylesheet" href="${escapeHtml(options.themeHref)}">
<style>${SITE_STYLE}</style>
<script src="/static/wiki_behavior.js" defer data-wiki3-external></script>
</head>
<body class="jp-Notebook">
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
