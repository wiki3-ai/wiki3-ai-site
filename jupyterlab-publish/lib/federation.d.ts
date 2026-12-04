/**
 * Module Federation wrapper for the wiki3 JupyterLite extension.
 *
 * What is left here is deliberately small: the commands this extension adds to the
 * Jupyter UX. Version control for the files you edit belongs there; publishing a site
 * does not, so it lives on the site and this bundle has no publish button, no repo
 * picker and no GitHub token handling.
 */
declare const container: {
    init: (sharedScope: any) => Promise<void>;
    get: (module: string) => Promise<() => Promise<{
        __esModule: boolean;
        default: any[];
    }>>;
    sharedScope: any;
};
export default container;
//# sourceMappingURL=federation.d.ts.map