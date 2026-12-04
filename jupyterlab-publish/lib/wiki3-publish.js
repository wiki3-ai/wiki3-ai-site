/**
 * The bridge to the publish engine that lives on this origin (`/wiki3/engine.js`).
 *
 * Publishing needs the same origin as the blob store and the Cloudflare relay, and the
 * engine is already written for that world (OPFS, `/blossom`, `/host/api/*`). Rather than
 * rebuild it here, the extension loads it and calls it: rendering stays in this bundle,
 * uploading and deploying stay in one place.
 *
 * The import is deliberately dynamic and by URL. A federated extension bundle cannot
 * reach across origins with a static import, and a cached bundle from an older deploy
 * must not pin an older engine -- hence the version query.
 */
const ENGINE_PATH = '/wiki3/engine.js';
const ENGINE_VERSION = '0.3.1';
let enginePromise = null;
export function loadEngine() {
    if (!enginePromise) {
        const url = `${location.origin}${ENGINE_PATH}?v=${ENGINE_VERSION}`;
        enginePromise = import(url).catch((error) => {
            enginePromise = null;
            throw new Error(`Could not load the publish engine from ${ENGINE_PATH} (${error?.message || error}). ` +
                'This notebook has to be published from the wiki3 site itself.');
        });
    }
    return enginePromise;
}
/** Publish already-rendered files. See `notebook-publish.ts` for the notebook case. */
export async function publishFiles(files, options = {}) {
    const engine = await loadEngine();
    return engine.publishSite({
        files,
        options,
        onStatus: options.onStatus,
        onLog: options.onLog,
    });
}
//# sourceMappingURL=wiki3-publish.js.map