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
 * It extends the exporter's own document, so the cells and the stylesheets stay the
 * exporter's -- this only adds the toolbar, the behaviour that makes its buttons work,
 * and the content width the pages have always had. The script is marked as external so a
 * preview can drop it.
 */
/** The bar over a notebook page, rendered from the addon's template. */
export const NAV_TEMPLATE_URL = '/static/wiki-nav.j2';

export const SITE_TEMPLATE = `{% extends "base" %}
{% block extra_head %}
<script src="/static/wiki_behavior.js" defer data-wiki3-external></script>
{% endblock %}
{% block before_notebook %}{% include "wiki-nav" %}{% endblock %}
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
 * A page stripped of what cannot load from a `blob:` URL, for the preview.
 */
export function asPreview(html: string): string {
  return html
    .split('\n')
    .filter((line) => !line.includes('data-wiki3-external'))
    .join('\n');
}
