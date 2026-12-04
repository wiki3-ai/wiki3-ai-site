/**
 * Order matters, and it is the order the nbconvert pages used: the toolbar styling first
 * so JupyterLab's own `.jp-Button` rules win over it, then Pygments (the code block's fill),
 * then the components, and last the theme variables, scoped by colour scheme.
 */
export const THEME_STYLESHEETS = [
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
export const PAGE_STYLESHEETS = [...THEME_STYLESHEETS];
/** Bumped whenever any of those files changes, so stored pages are rendered again. */
export const THEME_VERSION = 'jupyterlab-4.6-nbconvert-v3';
//# sourceMappingURL=site-theme.js.map