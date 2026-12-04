/**
 * Where a page's styling comes from.
 *
 * All of it already existed, and all of it is shipped by the addon: JupyterLab's component
 * stylesheet as nbconvert inlined it (`/static/jupyterlab.css`), the app's own theme
 * variables for each colour scheme (`/build/themes/@jupyterlab/…`), and the toolbar
 * styling the addon's page template carried (`/static/wiki.css`). Nothing here is written
 * into the browser bundle.
 */
export interface Stylesheet {
  href: string;
  media?: string;
}

/**
 * Order matters, and it is the order the nbconvert pages used: the toolbar styling first
 * so JupyterLab's own `.jp-Button` rules win over it, then Pygments (the code block's fill),
 * then the components, and last the theme variables, scoped by colour scheme.
 */
export const THEME_STYLESHEETS: Stylesheet[] = [
  { href: '/static/wiki.css', media: '' },
  { href: '/static/jupyterlab-pygments.css', media: '' },
  { href: '/static/jupyterlab.css', media: '' },
  {
    href: '/build/themes/@jupyterlab/theme-light-extension/index.css',
    media: '(prefers-color-scheme: light), (prefers-color-scheme: no-preference)'
  },
  {
    href: '/build/themes/@jupyterlab/theme-dark-extension/index.css',
    media: '(prefers-color-scheme: dark)'
  }
];

/** Every stylesheet a published page links, in load order. */
export const PAGE_STYLESHEETS: Stylesheet[] = [...THEME_STYLESHEETS];

/** Bumped whenever any of those files changes, so stored pages are rendered again. */
export const THEME_VERSION = 'jupyterlab-4.6-nbconvert-v3';
