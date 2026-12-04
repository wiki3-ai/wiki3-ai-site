/**
 * The site's settings, as the Settings Editor sees them.
 *
 * These live in a schema (`schema/plugin.json`), so every knob is visible and editable in
 * Settings → Site publishing, greppable in `overrides.json`, and reviewable in a diff —
 * instead of a handful of values hidden in localStorage that only the code knew about.
 */
export const SITE_SETTINGS_PLUGIN = '@wiki3-ai/jupyterlab-publish:plugin';
export const SITE_SETTINGS_DEFAULTS = {
    autoPublish: true,
    publishDelay: 2.5,
    target: 'live',
    clientId: '',
    accountId: '',
    showDetails: false,
};
/**
 * Read the settings, or the defaults.
 *
 * Called once at activation and again on every change, so a setting takes effect without a
 * reload -- which is what makes it a setting rather than a build flag.
 */
export async function readSiteSettings(registry) {
    if (!registry?.load)
        return { ...SITE_SETTINGS_DEFAULTS };
    try {
        const loaded = await registry.load(SITE_SETTINGS_PLUGIN);
        const value = (key, fallback) => {
            try {
                const composite = loaded.get(key)?.composite;
                return composite === undefined || composite === null ? fallback : composite;
            }
            catch {
                return fallback;
            }
        };
        const target = value('target', SITE_SETTINGS_DEFAULTS.target);
        return {
            autoPublish: Boolean(value('autoPublish', SITE_SETTINGS_DEFAULTS.autoPublish)),
            publishDelay: Math.max(0, Number(value('publishDelay', SITE_SETTINGS_DEFAULTS.publishDelay)) || 0),
            target: target === 'draft' ? 'draft' : 'live',
            clientId: String(value('clientId', '')).trim(),
            accountId: String(value('accountId', '')).trim(),
            showDetails: Boolean(value('showDetails', false)),
        };
    }
    catch (error) {
        console.warn('[wiki3 site] settings are unavailable; using defaults', error);
        return { ...SITE_SETTINGS_DEFAULTS };
    }
}
/** Re-read the settings whenever they change, so an edit applies without a reload. */
export async function watchSiteSettings(registry, onChange) {
    if (!registry?.load)
        return;
    try {
        const loaded = await registry.load(SITE_SETTINGS_PLUGIN);
        loaded.changed.connect(() => {
            void readSiteSettings(registry).then(onChange);
        });
    }
    catch (error) {
        console.warn('[wiki3 site] cannot watch settings', error);
    }
}
//# sourceMappingURL=site-settings.js.map