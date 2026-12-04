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
  /** `prod` promotes the tree to the published site; empty means this host's own content. */
  pointer?: 'draft' | 'prod' | '';
  /** Defaults to the notebook title, slugged. */
  workerName?: string;
  /** Optional hostname to serve the published page on, in `zone`. */
  domain?: string;
  zone?: string;
  clientId?: string;
  accountId?: string;
  /** `site` updates this site's own content; `worker` deploys a copy into the account. */
  target?: 'site' | 'worker';
  /** The site as { path: { sha256, size, type } }, when the bytes are not all in hand. */
  tree?: Record<string, { sha256: string; size: number; type?: string; alias?: boolean }>;
  /** Where a blob the server does not have can still be read, by path. */
  loadFile?: (path: string) => Promise<Uint8Array | null>;
  /** The browser's own store. A sync uploads from it, so no page is re-rendered. */
  store?: unknown;
  /** Origin to send a reader back to for paths the published site does not contain. */
  fallback?: string;
  onStatus?: (text: string) => void;
  onLog?: (text: string) => void;
}

export interface Wiki3Result {
  url: string;
  workerUrl: string;
  workerName: string;
  account: string;
  /** `site` means this origin's own content moved; nothing was deployed. */
  mode: 'manifest' | 'inline' | 'site';
  /** The hash of the tree that is live, for a site publish. */
  cid?: string;
  files: number;
  blobs: number;
  uploaded: number;
  present?: number;
  domainError?: string;
}

/**
 * The engine's surface, as this extension uses it.
 *
 * `publishSite` is the part an author drives. The rest is the site's control plane: the
 * editor signs in with it, and a promotion is one pointer copy. They are documented in
 * `browser-origin/WIKI3-SITE.md`.
 */
interface Engine {
  publishSite(options: {
    files: BundleFile[];
    options: Wiki3Options & { title?: string };
    onStatus?: (text: string) => void;
    onLog?: (text: string) => void;
  }): Promise<Wiki3Result>;
  openStore(options?: { dir?: string }): Promise<unknown>;
  loadConfig(): Promise<{ clientId?: string; scopes?: string; draftOrigin?: string }>;
  saveConfig(patch: Record<string, unknown>): Record<string, unknown>;
  ensureSession(options?: { clientId?: string; scopes?: string; onStatus?: (text: string) => void }): Promise<unknown>;
  /** Whether this tab already holds a session, so a publish can start without a popup. */
  signedIn(): boolean;
  // Who signs a publish, and the key that can be brought from somewhere else.
  siteIdentity(): Promise<{ source: 'extension' | 'local'; pubkey: string; npub: string } | null>;
  importSiteKey(input: string): Promise<{ npub: string }>;
  exportSiteKey(): string | null;
  forgetSiteKey(): void;
  generateSiteKey(): Promise<{ npub: string }>;
  forgetToken(): void;
  promoteDraft(options?: { onStatus?: (text: string) => void; onLog?: (text: string) => void }): Promise<{ cid?: string }>;
}

const ENGINE_PATH = '/wiki3/engine.js';
const ENGINE_VERSION = '0.6.0';

let enginePromise: Promise<Engine> | null = null;

export function loadEngine(): Promise<Engine> {
  if (!enginePromise) {
    const url = `${location.origin}${ENGINE_PATH}?v=${ENGINE_VERSION}`;
    enginePromise = import(url).catch((error: unknown) => {
      enginePromise = null;
      throw new Error(
        `Could not load the publish engine from ${ENGINE_PATH} (${(error as Error)?.message || error}). ` +
        'This notebook has to be published from the wiki3 site itself.',
      );
    });
  }
  return enginePromise;
}

/** Publish already-rendered files. See `site-render.ts` for where they come from. */
export async function publishFiles(files: BundleFile[], options: Wiki3Options = {}): Promise<Wiki3Result> {
  const engine = await loadEngine();
  return engine.publishSite({
    files,
    options,
    onStatus: options.onStatus,
    onLog: options.onLog,
  });
}
