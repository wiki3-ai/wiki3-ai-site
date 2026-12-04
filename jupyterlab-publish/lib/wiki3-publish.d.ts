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
export interface BundleFile {
    path: string;
    text?: string;
    base64?: string;
    type?: string;
}
export interface Wiki3Options {
    /** Defaults to the notebook title, slugged. */
    workerName?: string;
    /** Optional hostname to serve the published page on, in `zone`. */
    domain?: string;
    zone?: string;
    clientId?: string;
    accountId?: string;
    onStatus?: (text: string) => void;
    onLog?: (text: string) => void;
}
export interface Wiki3Result {
    url: string;
    workerUrl: string;
    workerName: string;
    account: string;
    mode: 'manifest' | 'inline';
    files: number;
    blobs: number;
    uploaded: number;
    domainError?: string;
}
interface Engine {
    publishSite(options: {
        files: BundleFile[];
        options: Wiki3Options & {
            title?: string;
        };
        onStatus?: (text: string) => void;
        onLog?: (text: string) => void;
    }): Promise<Wiki3Result>;
}
export declare function loadEngine(): Promise<Engine>;
/** Publish already-rendered files. See `notebook-publish.ts` for the notebook case. */
export declare function publishFiles(files: BundleFile[], options?: Wiki3Options): Promise<Wiki3Result>;
export {};
//# sourceMappingURL=wiki3-publish.d.ts.map