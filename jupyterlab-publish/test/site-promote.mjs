// A promotion must be a pointer move, never a publish.
//
// The site's pages are already blobs in the bucket and the draft pointer already names the
// tree, so "publish to wiki3.ai" copies one key. The way that quietly stops being true is
// someone reaching for publishSiteFromDrive to "make sure", which re-reads the drive and
// re-uploads every page — slow, and it rewrites what was reviewed with whatever the drive
// holds now. So the command, and the engine call behind it, are checked here.

import { readFileSync } from 'node:fs';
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

/** The body of a named function, from its `export ...function name` to the next top-level `}`. */
function bodyOf(source, name) {
  const start = source.search(new RegExp(`function ${name}\\s*\\(`));
  if (start < 0) return '';
  const end = source.indexOf('\n}\n', start);
  return source.slice(start, end < 0 ? undefined : end);
}

// ---- the editor command ----------------------------------------------------

const federation = read('src/federation.ts');
const promoteBlock = federation.slice(federation.indexOf('app.commands.addCommand(PUBLISH_LIVE'));
const promoteExecute = promoteBlock.slice(0, promoteBlock.indexOf('});'));

check('the live command promotes', promoteExecute.includes('promoteSiteToLive('));
check('the live command does not publish', !promoteExecute.includes('publishSiteFromDrive'));
check('the live command names the live site', promoteBlock.includes('wiki3.ai'));

// The site's own Publish button means live, so it runs the sync and then the promotion.
const buttonEntry = federation.slice(federation.indexOf('?wiki3=publish'));
check('the Publish button promotes too', buttonEntry.includes('execute(PUBLISH_LIVE)'));
check('the Publish button promotes only after a sync', /const synced = await app\.commands\.execute\(PUBLISH_SITE\)[\s\S]*?if \(!synced\) return;[\s\S]*?execute\(PUBLISH_LIVE\)/.test(buttonEntry));
check('a failed sync yields no outcome', federation.includes(".catch(() => null)"));

const sitePublish = read('src/site-publish.ts');
const promote = bodyOf(sitePublish, 'promoteSiteToLive');
check('promotion goes through the engine', promote.includes('promoteDraft('));
check('promotion reads no drive', !promote.includes('contents'));
check('promotion stores nothing', !promote.includes('storeWholeSite') && !promote.includes('publishFiles'));

// ---- the engine -----------------------------------------------------------

const engine = read('../browser-origin/public/engine.js');
const promoteDraft = bodyOf(engine, 'promoteDraft');
check('the engine exports promoteDraft', engine.includes('export async function promoteDraft'));
check('promoteDraft posts to the promote endpoint', promoteDraft.includes('/site/promote'));
check('promoteDraft authorises with a ticket', promoteDraft.includes('Ticket ${ticket}'));
check('promoteDraft uploads nothing', !/upload|backup\(|publishSite|publishFromStore/.test(promoteDraft));
check('promoteDraft renders nothing', !/render|manifest\.files/.test(promoteDraft));
check('promoteDraft explains a host that cannot sign', promoteDraft.includes('503'));

// ---- what ships -----------------------------------------------------------

const bundle = read('../docs/wiki3/engine.js');
check('the shipped engine carries the promote call', bundle.includes('site/promote'));
check('the shipped engine exports promoteDraft', /promoteDraft as|promoteDraft,|as promoteDraft/.test(bundle));

const savePublish = read('src/save-publish.ts');
check('the shipped engine is versioned', /engine\.js\?v=\d+/.test(savePublish));

// ---- one editing origin ---------------------------------------------------
//
// The pages a browser holds live in that origin's storage, so a second editor origin is a
// second drive; and only the drafting Worker can sign a ticket. Both commands therefore
// refuse on a published host, and the Worker sends /lab to the drafting host.

const siteWithoutComments = sitePublish.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
check('site commands check the host first', federation.includes('if (!(await isDraftingHost())) return showDraftingNotice();'));
check('the host check counts workers.dev as drafting', siteWithoutComments.includes('/\\.workers\\.dev$/i.test(location.host)'));
check('the notice names the drafting editor', siteWithoutComments.includes('/lab/index.html'));

const worker = read('../wiki3-site/worker.js');
check('the Worker redirects the editor', /Response\.redirect\(drafting \+ url\.pathname \+ url\.search, 302\)/.test(worker));
check('the redirect covers /lab paths', worker.includes('url.pathname.startsWith("/lab/")'));
check('the redirect needs a configured origin', worker.includes('String(env.DRAFT_ORIGIN || "")'));

const config = JSON.parse(read('../docs/wiki3/config.json'));
check('the deployment ships the drafting origin', /^https:\/\//.test(config.draftOrigin || ''));

console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
