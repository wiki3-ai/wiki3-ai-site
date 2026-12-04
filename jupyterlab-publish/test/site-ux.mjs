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
  'an unattended publish does not open a popup the browser will block',
  /if \(engine\?\.signedIn\?\.\(\)\)/.test(federation) && /'Sign in'/.test(federation),
);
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

// ---- the secret is where the operator is ----------------------------------
//
// Publishing from the host readers use needs a signable ticket there, or the first save
// fails with a 503 the author cannot act on.

const prod = read('../wrangler.prod.toml');
const drafts = read('../wrangler.toml');
check('both deployments can publish', /SITE_PUBLISHERS/.test(prod) && /SITE_PUBLISHERS/.test(drafts));

console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
