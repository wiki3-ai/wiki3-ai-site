// How publishing presents itself, and what a publish is allowed to cost.
//
// Two things kept going wrong here and both are cheap to check. A promotion drifting back
// into a full publish (re-reading the drive and re-uploading every page), and the UI
// drifting back into bespoke popups floating over the notebook instead of the status bar,
// notifications and dialogs JupyterLab already has.

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

let failures = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failures += 1;
};

/** The body of a named function, from its declaration to the next top-level closing brace. */
function bodyOf(source, name) {
  const start = source.search(new RegExp(`function ${name}\\s*\\(`));
  if (start < 0) return '';
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end < 0 ? undefined : end);
}

const federation = read('src/federation.ts');
const sitePublish = read('src/site-publish.ts');
const savePublish = read('src/save-publish.ts');
const siteUi = read('src/site-ui.ts');
const settings = read('src/site-settings.ts');

// ---- saving publishes -----------------------------------------------------
//
// The painless path: an author saves a notebook and the site is up to date. No button to
// find, no second place to go.

check('saving publishes', federation.includes('if (changed && settings.autoPublish) schedulePublish();'));
check('a publish is debounced', /setTimeout\(\(\) => void publishUnattended\(\), delay\)/.test(federation));
check(
  'an unattended publish never opens a popup the browser would block',
  // A key signs locally, so the save path can publish without a gesture; a browser with
  // no credential at all is asked, and the answer is where consent comes from.
  /const key = await engine\?\.siteIdentity\?\.\(\)/.test(federation) &&
    /if \(engine\?\.signedIn\?\.\(\) \|\| key \|\| !engine\)/.test(federation) &&
    /'Publishing identity…'/.test(federation),
);
check(
  'a key can be brought, shown and forgotten',
  ['importSiteKey', 'exportSiteKey', 'forgetSiteKey', 'generateSiteKey', 'siteIdentity'].every((name) =>
    read('../browser-origin/public/engine.js').includes(`export ${name === 'siteIdentity' ? 'async function' : name.startsWith('import') || name.startsWith('generate') ? 'async function' : 'function'} ${name}`),
  ),
);
check('an nsec is accepted as a key', read('../browser-origin/public/blossom.js').includes('secretFromInput') &&
  read('../browser-origin/public/blossom.js').includes('nsec'));
check('publishing after save is a setting', /autoPublish/.test(settings) && /publishDelay/.test(settings));
check('only one publish runs at a time', /if \(inflight\) return inflight;/.test(federation));

// ---- promotion is still a pointer copy ------------------------------------

const promote = bodyOf(sitePublish, 'promoteDraftToLive');
check('the promotion uses the engine call', promote.includes('promoteDraft('));
check('the promotion reads no drive', !promote.includes('contents'));
check('the promotion uploads nothing', !/upload|publishFiles|publishSite/.test(promote));

const engine = read('../browser-origin/public/engine.js');
const promoteDraft = bodyOf(engine, 'promoteDraft');
check('the engine posts to the promote endpoint', promoteDraft.includes('/site/promote'));
check('the engine promotion uploads nothing', !/upload|backup\(|publishSite|publishFromStore/.test(promoteDraft));

// ---- the UI is JupyterLab's ----------------------------------------------

check('the status bar carries the state', federation.includes('createSiteUi(') && siteUi.includes('registerStatusItem'));
check(
  'the status item joins an existing status bar group when there is no service',
  siteUi.includes('jp-StatusBar-Right') && siteUi.includes('jp-StatusBar-Left'),
);
check('the status bar is injected, not reached for', federation.includes("optional.push(['statusBar', statusModule.IStatusBar])"));
check('news goes to the notification centre', siteUi.includes('Notification.error') && siteUi.includes('Notification.success'));
check('questions go to a dialog', siteUi.includes('showDialog') && siteUi.includes('Dialog.okButton'));
check('there is a Site menu', federation.includes('mainMenu.addMenu(menu') && federation.includes("menu.title.label = 'Site'"));
check('every command is in the palette', federation.includes("category: 'Site' })"));
check('settings are a real schema', existsSync(join(root, 'schema/plugin.json')));

const schema = JSON.parse(read('schema/plugin.json'));
check('the schema names the settings', Boolean(schema.properties?.autoPublish && schema.properties?.target));
check('the schema is shipped', read('package.json').includes('build:schema'));

// No bespoke overlay left in the publishing path.
check('publishing draws no overlay', !/function overlay/.test(sitePublish) && !/function overlay/.test(savePublish));
check('saving shows no floating badge', !/wiki3-sync-badge/.test(savePublish));

// ---- one publish, one engine, one pointer ---------------------------------

const engineChoice = read('src/wiki3-publish.ts');
check(
  'one engine loader, with one version',
  !/engine\.js\?v=/.test(savePublish) &&
    engineChoice.includes('export function loadEngine') &&
    /ENGINE_VERSION = '[0-9.]+'/.test(engineChoice),
);
check('the command publishes the drive', /addCommand\(PUBLISH_SITE[\s\S]{0,400}publish\(\)/.test(federation));
check('the site Publish button publishes', /wiki3=publish[\s\S]*?then\(\(\) => publish\(\)\)/.test(federation));

// ---- the deployment -------------------------------------------------------
//
// Our own values must not leak into the config the Deploy to Cloudflare button reads, and
// an unconfigured site must still be publishable or a one-click deploy is a dead site.

const prod = read('../wrangler.prod.toml');
const drafts = read('../wrangler.draft.toml');
check('both deployments can publish', /SITE_PUBLISHERS/.test(prod) && /SITE_PUBLISHERS/.test(drafts));

const template = read('../wrangler.toml');
const value = (source, key) => (source.match(new RegExp(`^${key} = "(.*)"`, 'm')) || [])[1];
check('the template is not one of our Workers', !/^name = "wiki3-site"$/m.test(template) && !/^name = "wiki3-site-home"$/m.test(template));
check('the template names no publisher', value(template, 'SITE_PUBLISHERS') === '');
check('the template points at no bucket URL', value(template, 'BLOB_PUBLIC_URL') === '');
check('the template deploys the build', template.includes('directory = "./docs"') && template.includes('run_worker_first = true'));

const content = read('../wiki3-site/content.js');
const permit = bodyOf(content, 'permitPublisher');
check(
  'an unconfigured site can be claimed',
  /const OWNER = "__site\/owner\.json"/.test(content) && permit.includes('claimed: true') && permit.includes('OWNER'),
);
check('a claim needs an authorised, first publish', permit.includes('readPointer(env, site)') && permit.includes('record?.identity'));
check('both write paths ask the same question', (content.match(/await permitPublisher\(/g) || []).length === 2);

const shipped = JSON.parse(read('../docs/wiki3/config.json'));
check('the shipped engine config is deployment-neutral', JSON.stringify(shipped) === '{}');

// The button, and the page that explains it.
check('the front page offers the button', /deploy\.workers\.cloudflare\.com\/\?url=https:\/\/github\.com\/wiki3-ai\/wiki3-ai-site/.test(read('../README.md')));
check('the deploy guide offers the button', /deploy\.workers\.cloudflare\.com\/\?url=/.test(read('../DEPLOY.md')));
check('the deploy guide says what the secret is for', /TICKET_SECRET/.test(read('../DEPLOY.md')));

console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
