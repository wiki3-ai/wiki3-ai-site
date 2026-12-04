/**
 * The one renderer.
 *
 * Publishing a page and exporting one have to produce the same HTML, or the
 * site and the download will disagree about what a notebook looks like. So
 * there is a single renderer: the exporter's. Its source is compiled into an
 * ES module at build time (see `build:renderer` in package.json) and fetched
 * here, on demand, from this extension's own static directory.
 *
 * Loading it lazily keeps the 4MB of Shiki and MathJax out of the lab's
 * startup path; nothing renders until a notebook is saved or the site is
 * synced.
 */

import { SITE_TEMPLATE } from './site-chrome';
import { PAGE_STYLESHEETS, THEME_VERSION } from './site-theme';

/** The template settings the exporter understands. */
export interface TemplateSettings {
  template?: string;
  templates: { name: string; source: string }[];
}

/** The slice of the exporter's standalone module this module needs. */
export interface Renderer {
  renderNotebook(
    notebook: unknown,
    settings: TemplateSettings,
    variables?: Record<string, unknown>
  ): Promise<string>;
  /** Changes when the rendered markup changes. */
  RENDERER_VERSION: string;
  /** Render a template -- the site's own pages are templates, not strings of HTML here. */
  renderTemplate(
    source: string,
    context: Record<string, unknown>
  ): Promise<string>;
}

/** Where the compiled renderer sits, relative to the app root. */
export function rendererUrl(): string {
  const base = document.body?.dataset?.baseUrl || '/';
  const root = new URL(base, window.location.href);
  if (!root.pathname.endsWith('/')) root.pathname += '/';
  return new URL(
    'extensions/@wiki3-ai/jupyterlab-publish/render/renderer.js',
    root
  ).href;
}

/**
 * Everything that decides what a rendered page looks like, for the store to
 * compare against next time.
 */
export async function rendererIdentitySource(): Promise<string> {
  const { RENDERER_VERSION } = await loadRenderer();
  // The theme stylesheet is a file this build ships, so its version is ours to bump.
  const sheets = PAGE_STYLESHEETS.map((sheet) => `${sheet.href} ${sheet.media ?? ''}`).join('\n');
  return `${RENDERER_VERSION}\n${THEME_VERSION}\n${sheets}\n${SITE_TEMPLATE}`;
}

let pending: Promise<Renderer> | null = null;

/**
 * Load the renderer, once.
 *
 * A failed load is not cached: a browser that was offline when the site was
 * first saved should be able to render on the next attempt.
 */
export function loadRenderer(): Promise<Renderer> {
  if (!pending) {
    const url = rendererUrl();
    // The URL is decided at run time, so it cannot be bundled.
    pending = (import(/* @vite-ignore */ url) as Promise<Renderer>).catch(
      (error: unknown) => {
        pending = null;
        throw new Error(
          `The page renderer could not be loaded from ${url}. ` +
            `Rebuild this extension with \`npm run build:prod\`. ` +
            `(${error instanceof Error ? error.message : String(error)})`
        );
      }
    );
  }
  return pending;
}
