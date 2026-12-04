/**
 * What was rendered last time, and by what.
 *
 * A sync should render a notebook because the notebook changed, not because a sync
 * happened. That needs two facts per notebook -- the hash of the source, and the identity
 * of the thing that rendered it -- kept somewhere that survives a reload. Both live here,
 * in the site's own store, next to the pages they describe.
 *
 * The renderer's identity is a hash of the code that does the rendering (the extension
 * bundle) folded together with the stylesheet it inlines, because a page is made of both.
 * If the bundle cannot be read, the deployed package version stands in for it: coarser,
 * so it re-renders more often than it must, but never wrongly reuses a page.
 */
export const RECORDS_PATH = '/.wiki3/render.json';
export function emptyRecords() {
    return { version: 1, renderer: '', notebooks: {}, indexes: {} };
}
export async function sha256Hex(input) {
    const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
    // `TextEncoder` hands back a fresh, non-shared buffer, which is what `digest` wants.
    const digest = await crypto.subtle.digest('SHA-256', bytes.buffer);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
export async function loadRecords(store) {
    try {
        const file = await store.bytes(RECORDS_PATH);
        if (!file)
            return emptyRecords();
        const parsed = JSON.parse(new TextDecoder().decode(file.bytes));
        if (parsed?.version !== 1)
            return emptyRecords();
        return {
            version: 1,
            renderer: String(parsed.renderer || ''),
            notebooks: parsed.notebooks && typeof parsed.notebooks === 'object' ? parsed.notebooks : {},
            indexes: parsed.indexes && typeof parsed.indexes === 'object' ? parsed.indexes : {},
        };
    }
    catch {
        return emptyRecords();
    }
}
export async function saveRecords(store, records) {
    const bytes = new TextEncoder().encode(JSON.stringify(records));
    await store.set(RECORDS_PATH, bytes, 'application/json');
    await store.settled();
}
/** Read a stored file's text, or null. Pages and sources are written as text. */
export function storeReader(store) {
    return async (path) => {
        const file = await store.bytes(path);
        return file ? new TextDecoder().decode(file.bytes) : null;
    };
}
// ---- renderer identity -----------------------------------------------------
let codePromise = null;
/** Where the extension's own bundle is served from, if it can be found. */
function bundleUrl() {
    const entries = performance.getEntriesByType('resource').map((entry) => entry.name);
    const found = entries.find((name) => name.includes('@wiki3-ai/jupyterlab-publish/index.js'));
    return found || `${location.origin}/extensions/@wiki3-ai/jupyterlab-publish/index.js`;
}
async function codeIdentity() {
    try {
        const response = await fetch(bundleUrl(), { cache: 'no-store' });
        if (response.ok)
            return await sha256Hex(new Uint8Array(await response.arrayBuffer()));
    }
    catch {
        // Offline, or the bundle is not where it usually is.
    }
    // A version cannot tell two builds apart, but it does change when the package does,
    // which is the failure that matters: reusing a page after the renderer changed.
    try {
        const response = await fetch(`${location.origin}/extensions/@wiki3-ai/jupyterlab-publish/package.json`, {
            cache: 'no-store',
        });
        if (response.ok) {
            const manifest = await response.json();
            if (manifest?.version)
                return `version:${manifest.version}`;
        }
    }
    catch {
        // Fall through.
    }
    return 'unknown';
}
/**
 * Identity of the rendering: the code, plus the stylesheet it inlines.
 *
 * Two pages rendered by different bundles are different pages even if the notebook did not
 * change; so is a page rendered before and after a theme change, because the collected CSS
 * is part of what was written.
 */
export function rendererIdentity(appCss) {
    if (!codePromise)
        codePromise = codeIdentity();
    return codePromise.then((code) => sha256Hex(`${code}\n${appCss}`));
}
//# sourceMappingURL=site-cache.js.map