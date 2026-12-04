/**
 * Publish the site this browser holds to the account that owns it.
 *
 * By the time this runs the work is already done: the pages were rendered and stored when
 * notebooks were saved. Publishing reads that store, uploads what the server does not have,
 * and moves one pointer. Nothing is rendered here that a save would have rendered
 * differently, which is what makes "the site" a thing that exists in the browser rather
 * than in a deploy.
 *
 * This is the only step that needs Cloudflare, and the only step that can ask. It reports
 * through `SiteUi`, so the state of a publish is in the status bar and the notification
 * centre -- where JupyterLab puts that kind of news -- and not in a box of its own.
 */
import { previewOf, renderSite } from './site-render';
import { asPreview } from './site-chrome';
import { rendererIdentitySource } from './renderer';
import { clearPending, loadEngine, siteStore, storeWholeSite, treeFor } from './save-publish';
import { loadRecords, rendererIdentity, saveRecords, storeReader } from './site-cache';
import { publishFiles } from './wiki3-publish';
/** The pointer value the engine understands, from the setting an author sees. */
function pointerFor(target) {
    if (target === 'live')
        return 'prod';
    if (target === 'draft')
        return 'draft';
    return '';
}
const stamp = () => new Date().toLocaleTimeString();
/**
 * Render every notebook on this drive, store the pages, and publish them.
 *
 * The upload sends bytes that were already in the store -- `files: []` is not a trick, it is
 * the statement that nothing here needs to render first. If a page had not been saved, the
 * publish sends the page from its last save, which is the honest behaviour: the site is
 * what the editor made, not what this function guessed.
 */
export async function publishSiteFromDrive(options) {
    const { ui } = options;
    ui.set({ phase: 'working', label: 'Publishing…', detail: 'Collecting the pages this browser holds' });
    try {
        const store = await siteStore();
        const renderer = await rendererIdentity(await rendererIdentitySource());
        const records = await loadRecords(store);
        const read = storeReader(store);
        const rendered = await renderSite({
            contents: options.contents,
            onStatus: (text) => ui.set({ detail: text }),
            cache: { renderer, records: records.notebooks, indexes: records.indexes, read },
        });
        if (options.previewOnly) {
            const pages = [];
            for (const path of rendered.paths) {
                if (!path.endsWith('.html'))
                    continue;
                const html = previewOf(rendered, path) || (await read(path));
                if (html)
                    pages.push({ path, html: asPreview(html) });
            }
            ui.set({ phase: 'ready', label: 'Site', detail: `${pages.length} page(s) ready; nothing was published` });
            ui.preview({ title: 'Preview — nothing is published', pages });
            return { site: rendered };
        }
        // Only the pages that were rendered are written; everything else is already in the
        // store under the hash the tree will name.
        if (rendered.files.length)
            await storeWholeSite(rendered);
        const tree = treeFor(store, rendered.paths);
        await saveRecords(store, {
            version: 1,
            renderer,
            notebooks: rendered.records,
            indexes: rendered.indexes,
        });
        ui.set({ detail: 'Uploading — the only step that needs your account' });
        const result = await publishFiles([], {
            target: 'site',
            pointer: pointerFor(options.target),
            tree,
            store,
            onStatus: (text) => ui.set({ detail: text }),
            onLog: (text) => {
                if (options.showDetails)
                    console.log('[wiki3 publish]', text);
            },
        });
        clearPending();
        const url = result.url || location.origin;
        ui.set({
            phase: 'ready',
            label: 'Published',
            detail: `Published at ${stamp()} — ${result.files} page(s), ${result.uploaded} new file(s)` +
                (result.cid ? `\nsite ${result.cid}` : '') +
                `\n${url}`,
        });
        ui.notify('success', `Published ${result.files} page(s) to ${url}`, [
            { label: 'Open site', run: () => window.open(url, '_blank', 'noopener') },
        ]);
        if (options.showDetails) {
            console.log(`[wiki3 publish] ${result.files} page(s), ${result.uploaded} new, ${result.blobs} total`);
        }
        return { site: rendered, result };
    }
    catch (error) {
        const message = String(error?.message || error);
        console.error('[wiki3 publish]', error);
        ui.set({ phase: 'failed', label: 'Publish failed', detail: message });
        // The two failures people actually hit are "who are you" and "the site does not know
        // you", so the notification offers exactly those two repairs.
        const refused = /publishers|may not publish|Publishing identity|npub|not allowed/i.test(message);
        const setup = /\b(client|oauth|session|ticket)\b/i.test(message);
        ui.notify('error', `Publishing failed: ${message}`, [
            { label: 'Try again', run: () => void publishSiteFromDrive(options).catch(() => undefined) },
            refused
                ? { label: 'Publishing identity…', run: () => void publishingIdentity(ui).catch(() => undefined) }
                : setup
                    ? { label: 'Publisher setup', run: () => window.open('/wiki3/setup', '_blank', 'noopener') }
                    : { label: 'Details in console', run: () => console.error(error) },
        ]);
        throw error;
    }
}
/**
 * Make the live site serve the tree the draft already has.
 *
 * A pointer copy, not a publish: no rendering, no uploads. It exists so an operator can
 * stage a site with `target: draft` and go live deliberately, and it is the only command
 * whose cost does not depend on the size of the site.
 */
export async function promoteDraftToLive(ui) {
    ui.set({ phase: 'working', label: 'Promoting…', detail: 'Copying the draft pointer to the live site' });
    try {
        const engine = await loadEngine();
        const result = await engine.promoteDraft({
            onStatus: (text) => ui.set({ detail: text }),
            onLog: (text) => console.log('[wiki3 promote]', text),
        });
        ui.set({ phase: 'ready', label: 'Published', detail: `Promoted at ${stamp()}\nsite ${result?.cid || ''}` });
        ui.notify('success', 'The draft is now the live site.');
        return result;
    }
    catch (error) {
        const message = String(error?.message || error);
        ui.set({ phase: 'failed', label: 'Promotion failed', detail: message });
        ui.notify('error', `Could not promote the draft: ${message}`);
        throw error;
    }
}
/**
 * Who publishes, and how to change it.
 *
 * A site is locked either to a Cloudflare account or to a key, and the difference matters
 * to the person publishing: the account works from any browser after a consent popup, and a
 * key needs nothing from the server but its npub on the allow list. So this says which one
 * is in force, and offers the moves that make sense from here -- bring a key, take it to
 * another browser, or forget it.
 */
export async function publishingIdentity(ui) {
    const engine = await loadEngine();
    const identity = await engine.siteIdentity().catch(() => null);
    const signedIn = Boolean(engine.signedIn?.());
    const cloud = signedIn ? 'your Cloudflare account' : null;
    const key = identity ? `the key ${identity.npub}` : null;
    const now = [cloud, key].filter(Boolean);
    const where = now.length
        ? `Published by ${now.join(' and ')}.`
        : 'No identity yet: a key is made the first time you publish.';
    await ui.say({
        title: 'Publishing identity',
        body: `${where}\n\n` +
            'A key is a credential for this site, not your Nostr identity: give a site its own, and ' +
            'keep it somewhere safe. Add its npub to SITE_PUBLISHERS on the Worker to allow it, or set ' +
            'SITE_PUBLISHERS to "cf:<account id>" to allow a Cloudflare account instead.',
        actions: [
            {
                label: identity ? 'Use a different key…' : 'Use a key…',
                run: () => void chooseKey(ui).catch(() => undefined),
            },
            ...(identity
                ? [
                    {
                        label: 'Show the key…',
                        run: () => {
                            const exported = engine.exportSiteKey?.();
                            void ui.say({
                                title: 'The key this browser publishes with',
                                body: exported
                                    ? `${exported}\n\nKeep it with the site's other secrets. Anyone who has it can publish here.`
                                    : 'This browser has no key of its own: a NIP-07 extension is signing.',
                            });
                        },
                    },
                    {
                        label: 'Forget it',
                        run: () => {
                            engine.forgetSiteKey?.();
                            ui.set({ phase: 'signed-out', label: 'Site', detail: 'No publishing key in this browser' });
                            ui.notify('info', 'Forgotten. The next publish makes a new key, which the site will refuse until its npub is allowed.');
                        },
                    },
                ]
                : []),
        ],
    });
}
/** Paste a key someone already has, or make one here. */
async function chooseKey(ui) {
    const engine = await loadEngine();
    const pasted = await ui.askText({
        title: 'Use a key',
        body: 'Paste an nsec (or 64 hex characters) to publish with a key you already have, or leave it ' +
            'empty and one is generated here.',
        // The placeholder carries the instruction too: an input dialog may drop the body.
        placeholder: 'nsec1… (leave empty to generate one)',
        accept: 'Use it',
    });
    if (pasted === null)
        return;
    try {
        const result = pasted.trim()
            ? await engine.importSiteKey(pasted.trim())
            : await engine.generateSiteKey();
        const npub = result?.npub || '';
        const exported = engine.exportSiteKey?.();
        ui.set({ phase: 'ready', label: 'Site', detail: `Publishing key ${npub}` });
        await ui.say({
            title: pasted.trim() ? 'Key accepted' : 'Key generated',
            body: `${npub}\n\n` +
                'Add the npub to SITE_PUBLISHERS on the Worker (`nostr:<npub>`) so this site accepts it. ' +
                'Until then a publish is refused.' +
                (exported ? `\n\nThe key itself, if you want it on another browser:\n${exported}` : ''),
        });
    }
    catch (error) {
        ui.notify('error', `That key could not be used: ${error?.message || error}`);
    }
}
/** Sign in before anything needs to be published, so the first publish does not stall. */
export async function signIn(ui, options = {}) {
    ui.set({ phase: 'working', label: 'Signing in…', detail: 'Cloudflare consent opens in a popup' });
    try {
        const engine = await loadEngine();
        if (options.clientId || options.accountId) {
            engine.saveConfig({
                ...(options.clientId ? { clientId: options.clientId } : {}),
                ...(options.accountId ? { accountId: options.accountId } : {}),
            });
        }
        const config = await engine.loadConfig();
        if (!config.clientId) {
            ui.set({ phase: 'signed-out', label: 'Site', detail: 'No publishing client is configured yet' });
            const setup = await ui.ask({
                title: 'Set up publishing first',
                body: 'Publishing needs a Cloudflare OAuth client for this site. Publisher setup creates one ' +
                    'and stores its public id in this browser; it asks for an API token once.',
                accept: 'Open setup',
            });
            if (setup)
                openSetup();
            return false;
        }
        // ensureSession proves a stored token before trusting it, so a token left over from
        // an earlier tab is replaced rather than used until it fails mid-publish.
        await engine.ensureSession({ clientId: config.clientId, scopes: config.scopes || undefined });
        ui.set({ phase: 'ready', label: 'Site', detail: 'Signed in; saving a notebook publishes it' });
        ui.notify('success', 'Signed in to Cloudflare. Notebooks you save will be published.');
        return true;
    }
    catch (error) {
        const message = String(error?.message || error);
        ui.set({ phase: 'signed-out', label: 'Site', detail: message });
        ui.notify('error', `Sign-in failed: ${message}`, [
            { label: 'Publisher setup', run: () => openSetup() },
        ]);
        return false;
    }
}
export function signOut(ui) {
    void loadEngine()
        .then((engine) => engine.forgetToken())
        .catch(() => undefined)
        .finally(() => {
        ui.set({ phase: 'signed-out', label: 'Site', detail: 'Signed out; nothing is published until you sign in' });
        ui.notify('info', 'Signed out of Cloudflare for this tab.');
    });
}
export function openSetup() {
    window.open('/wiki3/setup', '_blank', 'noopener');
}
//# sourceMappingURL=site-publish.js.map