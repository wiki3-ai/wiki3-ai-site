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
/** The template settings the exporter understands. */
export interface TemplateSettings {
    template?: string;
    templates: {
        name: string;
        source: string;
    }[];
}
/** The slice of the exporter's standalone module this module needs. */
export interface Renderer {
    renderNotebook(notebook: unknown, settings: TemplateSettings, variables?: Record<string, unknown>): Promise<string>;
    /** Changes when the rendered markup changes. */
    RENDERER_VERSION: string;
    /** Render a template -- the site's own pages are templates, not strings of HTML here. */
    renderTemplate(source: string, context: Record<string, unknown>): Promise<string>;
}
/** Where the compiled renderer sits, relative to the app root. */
export declare function rendererUrl(): string;
/**
 * Everything that decides what a rendered page looks like, for the store to
 * compare against next time.
 */
export declare function rendererIdentitySource(): Promise<string>;
/**
 * Load the renderer, once.
 *
 * A failed load is not cached: a browser that was offline when the site was
 * first saved should be able to render on the next attempt.
 */
export declare function loadRenderer(): Promise<Renderer>;
//# sourceMappingURL=renderer.d.ts.map