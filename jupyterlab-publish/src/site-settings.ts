/**
 * The site's settings, as the Settings Editor sees them.
 *
 * These live in a schema (`schema/plugin.json`), so every knob is visible and editable in
 * Settings → Site publishing, greppable in `overrides.json`, and reviewable in a diff —
 * instead of a handful of values hidden in localStorage that only the code knew about.
 */

export const SITE_SETTINGS_PLUGIN = '@wiki3-ai/jupyterlab-publish:plugin';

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

export const SITE_SETTINGS_DEFAULTS: SiteSettings = {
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
export async function readSiteSettings(registry: any): Promise<SiteSettings> {
  if (!registry?.load) return { ...SITE_SETTINGS_DEFAULTS };

  try {
    const loaded = await registry.load(SITE_SETTINGS_PLUGIN);
    const value = <T>(key: keyof SiteSettings, fallback: T): T => {
      try {
        const composite = loaded.get(key)?.composite;
        return composite === undefined || composite === null ? fallback : (composite as T);
      } catch {
        return fallback;
      }
    };
    const target = value<'live' | 'draft'>('target', SITE_SETTINGS_DEFAULTS.target);
    return {
      autoPublish: Boolean(value('autoPublish', SITE_SETTINGS_DEFAULTS.autoPublish)),
      publishDelay: Math.max(0, Number(value('publishDelay', SITE_SETTINGS_DEFAULTS.publishDelay)) || 0),
      target: target === 'draft' ? 'draft' : 'live',
      clientId: String(value('clientId', '')).trim(),
      accountId: String(value('accountId', '')).trim(),
      showDetails: Boolean(value('showDetails', false)),
    };
  } catch (error) {
    console.warn('[wiki3 site] settings are unavailable; using defaults', error);
    return { ...SITE_SETTINGS_DEFAULTS };
  }
}

/** Re-read the settings whenever they change, so an edit applies without a reload. */
export async function watchSiteSettings(
  registry: any,
  onChange: (settings: SiteSettings) => void,
): Promise<void> {
  if (!registry?.load) return;
  try {
    const loaded = await registry.load(SITE_SETTINGS_PLUGIN);
    loaded.changed.connect(() => {
      void readSiteSettings(registry).then(onChange);
    });
  } catch (error) {
    console.warn('[wiki3 site] cannot watch settings', error);
  }
}
