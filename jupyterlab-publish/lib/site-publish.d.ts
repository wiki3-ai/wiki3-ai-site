/**
 * Sync the site this browser holds to the account that owns it.
 *
 * By the time this runs the work is already done: the pages were rendered and stored when
 * notebooks were saved. Syncing reads that store and uploads it, then moves one pointer.
 * Nothing is rendered here that a save would have rendered differently, which is what
 * makes "the site" a thing that exists in the browser rather than in a deploy.
 *
 * This is the only step that needs Cloudflare, and it is the only step that can ask.
 */
import { ContentsLike, RenderedSite } from './site-render';
import { Wiki3Result } from './wiki3-publish';
export interface PublishSiteOptions {
    contents: ContentsLike;
    /**
     * Which site to point at. The drafting host's own content is what syncing moves; `prod`
     * promotes that same tree to the published site (wiki3.dev), which is a pointer change
     * and uploads nothing new.
     */
    pointer?: 'draft' | 'prod';
    /** Render and store, but do not touch Cloudflare. */
    previewOnly?: boolean;
    /** Re-draw the "not synced" badge; the caller owns what clicking it does. */
    onSync?: () => void;
}
export interface PublishSiteOutcome {
    site: RenderedSite;
    result?: Wiki3Result;
}
/**
 * Is this the host the editor belongs to?
 *
 * Editing on the published host is not the same as publishing from it. The pages this
 * browser holds live in *this origin's* storage, so an editor on the published host is a
 * second drive that can silently diverge from the drafting one; and the published Worker
 * holds no signing secret, so a sync there could only fail — after asking for consent, and
 * with the error arriving as a ticket request the author cannot act on. One editing origin
 * is the only arrangement that stays honest, so anything else is turned away early.
 */
export declare function isDraftingHost(): Promise<boolean>;
/** Say where editing happens, and offer the way there. */
export declare function showDraftingNotice(): Promise<void>;
/**
 * Make the published site serve the tree this browser last synced.
 *
 * Not a publish: the draft already points at a tree in the bucket, so this authorises one
 * request and copies a pointer. Nothing is rendered, read or uploaded -- a promotion costs
 * exactly one round trip, and a site with no changes is promoted as cheaply as one that has
 * a hundred.
 */
export declare function promoteSiteToLive(): Promise<{
    cid?: string;
} | null>;
/**
 * Bring the browser's copy of the site up to date, then send it to the site's account.
 *
 * The upload sends bytes that were already in the store -- `files: []` is not a trick, it
 * is the statement that nothing here needs to render first. If a page had not been saved,
 * the sync would publish the page from its last save, which is the honest behaviour: the
 * site is what the editor made, not what this dialog guessed.
 */
export declare function publishSiteFromDrive(options: PublishSiteOptions): Promise<PublishSiteOutcome>;
//# sourceMappingURL=site-publish.d.ts.map