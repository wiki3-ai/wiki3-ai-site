/**
 * Handing a generated site to the browser-origin control page.
 *
 * The control page (a Cloudflare Worker + tab) is where the content-addressed store,
 * the blob upload and the Cloudflare publish already live. This module opens that page,
 * waits for its `wiki3-ready` handshake and posts the files, so the notebook side only
 * has to produce HTML.
 */

export interface BundleFile {
  path: string;
  text?: string;
  base64?: string;
  type?: string;
}

export interface MountResult {
  count: number;
  files: string[];
}

/** Deployment default; publishers can override it in the extension settings. */
export const DEFAULT_HOST = 'https://wiki3-browser-origin.jim-2ad.workers.dev';

export interface OpenOptions {
  host?: string;
  /** Origin allowed to post bundles at the page, i.e. this JupyterLite. */
  allowOrigin?: string;
  timeoutMs?: number;
}

/**
 * Open the control page and resolve once it says it is listening. The page includes
 * `?allow=<this origin>` so it accepts the bundle below without widening its default.
 */
export function openControlPage({ host = DEFAULT_HOST, allowOrigin = location.origin, timeoutMs = 20000 }: OpenOptions = {}): Promise<Window> {
  const url = new URL('/host/', host);
  url.searchParams.set('allow', allowOrigin);

  const popup = window.open(url.toString(), 'wiki3-publish-host', 'width=560,height=820');
  if (!popup) {
    return Promise.reject(new Error('The wiki3 publishing window was blocked. Allow popups for this site and try again.'));
  }

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error('The wiki3 publishing window did not become ready. Reload it and try again.'));
    }, timeoutMs);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== popup || event.data?.type !== 'wiki3-ready') return;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(popup);
    };

    window.addEventListener('message', onMessage);
  });
}

/** Post the files and wait for the page to confirm what it mounted. */
export function sendBundle(popup: Window, files: BundleFile[], { timeoutMs = 30000 } = {}): Promise<MountResult> {
  return new Promise((resolve, reject) => {
    const id = `mount-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error('The publishing window did not confirm the upload.'));
    }, timeoutMs);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== popup || event.data?.type !== 'wiki3-mount-done' || event.data.id !== id) return;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve({ count: event.data.count, files: event.data.files || [] });
    };

    window.addEventListener('message', onMessage);

    // The popup's origin is whatever host it was opened from; postMessage needs it and
    // the page validates the sender itself.
    popup.postMessage({ type: 'wiki3-mount', id, files }, new URL(popup.location.origin).origin);
  });
}

/** Open, hand over, and report what the page ended up holding. */
export async function publishToHost(files: BundleFile[], options: OpenOptions = {}): Promise<MountResult> {
  const popup = await openControlPage(options);
  const result = await sendBundle(popup, files);
  popup.focus();
  return result;
}
