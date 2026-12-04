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
import { ContentsLike, RenderedSite } from './site-render';
import { Wiki3Result } from './wiki3-publish';
import { SiteUi } from './site-ui';
export interface PublishOptions {
    contents: ContentsLike;
    ui: SiteUi;
    /**
     * Which pointer the publish moves. Empty lets the host decide, which is right almost
     * always: the site you are looking at is the site you are publishing.
     */
    target?: 'live' | 'draft';
    /** Render and store, then show the pages, without publishing anything. */
    previewOnly?: boolean;
    /** Keep the last publish's numbers in the status bar tooltip and the console. */
    showDetails?: boolean;
}
export interface PublishSiteOutcome {
    site: RenderedSite;
    result?: Wiki3Result;
}
/**
 * Render every notebook on this drive, store the pages, and publish them.
 *
 * The upload sends bytes that were already in the store -- `files: []` is not a trick, it is
 * the statement that nothing here needs to render first. If a page had not been saved, the
 * publish sends the page from its last save, which is the honest behaviour: the site is
 * what the editor made, not what this function guessed.
 */
export declare function publishSiteFromDrive(options: PublishOptions): Promise<PublishSiteOutcome>;
/**
 * Make the live site serve the tree the draft already has.
 *
 * A pointer copy, not a publish: no rendering, no uploads. It exists so an operator can
 * stage a site with `target: draft` and go live deliberately, and it is the only command
 * whose cost does not depend on the size of the site.
 */
export declare function promoteDraftToLive(ui: SiteUi): Promise<{
    cid?: string;
} | null>;
/**
 * Who publishes, and how to change it.
 *
 * A site is locked either to a Cloudflare account or to a key, and the difference matters
 * to the person publishing: the account works from any browser after a consent popup, and a
 * key needs nothing from the server but its npub on the allow list. So this says which one
 * is in force, and offers the moves that make sense from here -- bring a key, take it to
 * another browser, or forget it.
 */
export declare function publishingIdentity(ui: SiteUi): Promise<void>;
/** Sign in before anything needs to be published, so the first publish does not stall. */
export declare function signIn(ui: SiteUi, options?: {
    clientId?: string;
    accountId?: string;
}): Promise<boolean>;
export declare function signOut(ui: SiteUi): void;
export declare function openSetup(): void;
//# sourceMappingURL=site-publish.d.ts.map