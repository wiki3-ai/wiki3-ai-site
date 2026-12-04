/**
 * The site's settings, as the Settings Editor sees them.
 *
 * These live in a schema (`schema/plugin.json`), so every knob is visible and editable in
 * Settings → Site publishing, greppable in `overrides.json`, and reviewable in a diff —
 * instead of a handful of values hidden in localStorage that only the code knew about.
 */
export declare const SITE_SETTINGS_PLUGIN = "@wiki3-ai/jupyterlab-publish:plugin";
export interface SiteSettings {
    /** Publish after a save, without being asked. */
    autoPublish: boolean;
    /** Seconds of quiet after the last save, so a run of saves is one publish. */
    publishDelay: number;
    /** Which pointer a publish moves. */
    target: 'live' | 'draft';
    /** Public OAuth client id, when it should not come from the setup page. */
    clientId: string;
    accountId: string;
    /** Keep the last publish's numbers in the status bar tooltip and the console. */
    showDetails: boolean;
}
export declare const SITE_SETTINGS_DEFAULTS: SiteSettings;
/**
 * Read the settings, or the defaults.
 *
 * Called once at activation and again on every change, so a setting takes effect without a
 * reload -- which is what makes it a setting rather than a build flag.
 */
export declare function readSiteSettings(registry: any): Promise<SiteSettings>;
/** Re-read the settings whenever they change, so an edit applies without a reload. */
export declare function watchSiteSettings(registry: any, onChange: (settings: SiteSettings) => void): Promise<void>;
//# sourceMappingURL=site-settings.d.ts.map