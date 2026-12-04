# Publishing wiki3.ai sites from the notebook

Status: **built.** The site is a Worker (`wiki3-site/worker.js`, deployed from
`wrangler.draft.toml` and `wrangler.prod.toml`) serving the JupyterLite build, the Cloudflare
relay and the blob store on one origin, and the publish engine runs inside the editor
extension. What follows is the design as it is, then the things that cost time getting here.

## The shape

`browser-origin/` was a test bed: a page you open to mount a folder and publish it. The
product is the site itself:

| Origin | Serves | Why |
| --- | --- | --- |
| `wiki3.ai` (or `<worker>.workers.dev`, or any hostname on the zone) | `docs/` (JupyterLite) | edit and run notebooks where you publish |
| `/host/api/*` | Cloudflare API relay | the API sends no CORS headers, so the page cannot call it |
| `/blossom/*` | blob store (R2) | bytes for every page and file a site publishes |
| `/host/oauth-callback` | consent popup landing | hands the code back to the opener |

That is `wiki3-site/worker.js` plus a wrangler config; it reuses the relay and blob modules
from `browser-origin/` rather than copying them. A new site gets `wrangler.toml`, the
template the Deploy to Cloudflare button reads; ours are `wrangler.draft.toml` and
`wrangler.prod.toml`.

For anyone other than the author, **Publish** is the same flow against their own
Cloudflare account: consent, their Worker, their site — the page they pressed it on is
the default content, and other scopes (a folder, a whole workspace) are just different
inputs to the same upload.

## What already exists

`browser-origin` can already do the storage half:

| Piece | Where | State |
| --- | --- | --- |
| Content-addressed store in the tab (OPFS, SHA-256 keys, lazy reads) | `public/blobs.js` | done |
| Blob server (BUD-01/02/06/11/12, R2) on `/blossom` | `blossom.js`, `blossom-r2.js` | done |
| Writes authorised by the Cloudflare session (`Ticket`) | `/blossom/ticket` | done |
| Publish as `path -> sha256` manifest + reader Worker | `public/manifest.js`, `public/engine.js` | done |
| Site survives closing the tab (bytes in R2, reader on the edge) | Cloudflare | done |
| Publish from inside the editor (no second window) | `jupyterlab-publish` → `/wiki3/engine.js` | done |
| One-time OAuth client for an origin | `/wiki3/setup` | done |
| Handing a generated site to the tab | `window.postMessage({type:"wiki3-mount"})` | done |

The publish seam is `/wiki3/engine.js` (built from `public/engine.js` by
`build-engine.sh`). The extension renders the notebook, then calls
`publishSite({files, options})` in the page it is already in: same origin as `/blossom`
and `/host/api/*`, no second window, no `postMessage`.

`window.postMessage({type:"wiki3-mount", files})` still exists for the control page, which
mounts a dragged folder in the store and serves it like any other file. `?allow=<origin>`
widens the accepted senders beyond the page's own origin.

## Generating the HTML

There is no HTML in the build. `jupyter lite build` ships an editor and the notebooks that
editor opens; every page is rendered from the drive, in the browser, by
`jupyterlab-publish/src/site-render.ts`, and published as blobs. A notebook that has been
saved *is* a page that is current — there is no second copy to fall out of step — and a
site created in a browser needs no build at all.

Rendering goes through `@jupyterlab/rendermime`, the renderer that drew the notebook on
screen, so a page is what the author saw: markdown, images, tables, ANSI output. HTML
outputs pass through as they are — a map or a chart is already the markup meant to be
published — with `loading="lazy"` added so a gallery of remote images cannot hold the
page's load event open, including inside the escaped `srcdoc` payload folium emits.

`nbconvert` was the old answer and is gone. It cannot run in a browser, so it could only
ever render what a build saw, which is not what an author editing in a browser has.

## History: git for the site

The site repo should be a real git repository so history, diffs and collaboration work.
Two layers:

- **git objects** via isomorphic-git in the browser, one repository per site, working
  tree backed by the blob store: a commit's tree references blob hashes, so a file that
  did not change is never re-fetched or re-hashed.

  *Implemented* in `browser-origin/public/gitrepo.js`. isomorphic-git comes from a CDN
  and gets a small in-memory POSIX filesystem; the repository itself is written back
  into the content-addressed store under `/.git/…`, so it survives a reload with no
  server. Committing only writes files whose bytes changed (`statusMatrix` decides), and
  publishing records the commit id in the manifest, which the reader exposes as
  `x-site-commit` and `/__manifest.json`.

  *Transport also implemented*: `syncRepo()` writes `/.git/pack.json` — the object list
  with each blob's sha256 — and the publish upload sends it, so a second browser needs
  one small file to know what exists. `pullRepo({packSha, blobs})` fetches only the
  objects whose hash is absent locally; measured 19/19 fetched into an empty store, then
  0 fetched / 19 skipped on the next pull.
- **ngit / gitworkshop** for the relay: pushes go to a git server that speaks Nostr
  (GRASP), and the same events can announce the repo. Blobs referenced by a commit are
  uploaded to `/blossom` and announced, which is what makes `clone` work in another
  browser: it fetches only the blobs it does not already have.

Practical order: manifest publish works today and needs no git. Git is the next layer
and should not be a prerequisite for the first wiki3.ai button.

## Only fetch what is missing

The rule the tab already follows, to keep it that way:

1. On load, read `index.json` (paths → hashes, sizes, types) — one small request.
2. To serve a path, fetch that blob only. Never the whole site.
3. To upload, ask the server which hashes it is missing (`HEAD /blossom/<sha256>`) and
   send only those.
4. After cloning a repo, compare tree entries with the local index and fetch the
   difference.

Anything that reads every blob to compute "what changed" defeats this; compare hashes,
not bytes.

## Only render what changed

A sync renders a page because the notebook changed, not because a sync happened. The facts
needed to decide that are kept in the site's own store, at `/.wiki3/render.json`, next to
the pages they describe:

- **the source hash** — sha256 of the notebook's saved JSON, which is the input to the
  render, so it is the honest question to ask;
- **the renderer's identity** — the exporter's `RENDERER_VERSION`, folded together with the
  stylesheet it inlines and with the site's own template and chrome styles. A page is made
  of all of those, so a new theme or a new template invalidates every page even when no
  notebook moved.

Three things are skipped, cheapest first:

1. **The read** — the drive's own `last_modified` and `size` match the record, so the
   notebook is not even fetched.
2. **The render** — the source hash matches and the page is still in the store, so the
   stored page is kept and only its metadata is refreshed.
3. **The index** — each directory index records a signature of what it lists (names,
   titles, subfolders, renderer). Unchanged signature, unchanged index.

What is left is one tree of hashes and one pointer update, and the engine already asks the
server which blobs it is missing rather than uploading the site. Measured on this repo's 21
notebooks: a first sync renders 21 and a second sync with nothing edited renders 0.

The records are per browser, like the pages. Clearing site data (JupyterLite's `?reset`
does) is a clean slate: everything is rendered again on the next sync, which is also the
safest failure mode.

## One site, one editor, one action

The operator works on the site readers use. There is no second site to visit and nothing to
switch on: you open `wiki3.ai/lab`, edit a notebook, and it is published.

| host | what it serves |
|---|---|
| `wiki3.ai`, `www.wiki3.ai` | the site (`__site/current.json`) |
| `<worker>.workers.dev` | the same build, pointed at `__site/draft.json` |

Both deployments are the same code and the same bucket, and both hold the same
`TICKET_SECRET`, so the editor can sign in and publish on either. `content.js` decides which
pointer a publish moves from the hostname (`siteOf`): on `wiki3.ai` a publish moves the live
site, and on the draft host it moves the draft. That is the whole difference.

The second deployment exists for one reason and one only: a Worker cannot hold both a
`workers.dev` hostname and a zone route for its own assets, because the asset layer loops and
Cloudflare answers 1042. It is not a place an author has to know about.

### The interaction is "save"

Saving a notebook renders its page, stores it in this browser, and — after the quiet time in
Settings — publishes the site. For an author the feature is Save; there is no button to
remember and no way to be looking at a stale site by accident.

Everything about the state of that lives where JupyterLab keeps state:

| where | what it says |
|---|---|
| status bar (`Site`, right side) | up to date · *n* pages to publish · publishing · failed; click to publish now |
| **Site** menu | publish, preview, open, sign in/out, promote, setup, settings |
| Command Palette → Site | the same commands, for anyone who lives there |
| notification centre | what was published, what failed, and what to do about it |
| Settings → Site publishing | publish-after-save, quiet time, target, client id, account id, logging |

The settings are a schema, not hidden `localStorage`: `jupyterlab-publish/schema/plugin.json`,
so they appear in the Settings Editor, can be overridden per deployment in `overrides.json`,
and show up in a diff.

### Draft, and promotion, for the people who want them

An operator can set **Which site a publish updates** to *draft* and publish a site nobody
sees, then run **Site → Promote the draft to live**. Promotion is `POST /site/promote` and it
does not render, read or upload anything:

1. it authorises the caller (a Cloudflare ticket, or a signed request) and checks the
   identity against `SITE_PUBLISHERS`;
2. it reads `__site/draft.json` and checks that the tree it names is in the bucket;
3. it writes `__site/current.json` with that cid.

So the cost of going live is unrelated to the size of the site, and what goes live is exactly
the tree that was staged. Two things follow:

* **`TICKET_SECRET` must be set on both Workers, with the same value.** It signs the ticket
  the editor presents after Cloudflare consent, and a ticket minted on one host is checked on
  the other. Generate one and set it twice; without it the ticket route answers 503
  ("TICKET_SECRET is not set on this server"), which reads as a broken site:

  ```bash
  openssl rand -hex 32 | npx wrangler secret put TICKET_SECRET --config wrangler.draft.toml
  openssl rand -hex 32 | npx wrangler secret put TICKET_SECRET --config wrangler.prod.toml
  ```

  (the same value in both, so do not generate it twice).
* **A published host picks a change up within `TREE_TTL_MS`** (20 s), the in-isolate cache of
  the live tree.

Deploy the two from the same tree:

```bash
npx wrangler deploy --config wrangler.draft.toml  # drafting host (workers.dev)
npx wrangler deploy --config wrangler.prod.toml   # wiki3.ai (+ www)
```

## The site is HTML; JavaScript is only for enhancement

What a reader downloads is a finished document: cells, outputs, syntax-highlighted code
and typeset maths are all in the file, styled by JupyterLab's own stylesheet (linked, or
inlined in a standalone export). An **exported** page
contains no script at all — verified on `files/map.ipynb`: 538 KB, 11 highlighted code
blocks, 2 typeset equations, 0 scripts.

A **published** page carries exactly one script, `/static/wiki_behavior.js`, marked
`data-wiki3-external`. It is the enhancement that turns the `publish` button and the theme
into behaviour; with it removed every page still reads correctly, which is why the preview
drops any line carrying that marker. Nothing else about the page is generated at read
time, and if the script fails to load the page is still complete.

This is why rendering happens at save/sync time rather than in the reader's browser: the
renderer (Shiki, MathJax, minijinja) is an authoring tool, and it is loaded only by the
lab, never by a page. It sits at
`extensions/@wiki3-ai/jupyterlab-publish/render/renderer.js` and is fetched on demand, so
an author who never saves a notebook never downloads it.

Consequently there is **one renderer**, not two: the site builder does not reimplement
cells, it asks the exporter to render the notebook and hands it a template that adds the
site's navigation. A downloaded page and a published page are the same markup, and cannot
drift.

## Phases

1. **Render the site from the drive, in the browser.** One page per notebook, an index
   per directory, sources alongside. *Done*: `site-render.ts` + `site-publish.ts`. The
   site's Publish button opens the editor with `?wiki3=publish`, which runs the
   `wiki3:site:publish` command; the same command is in the Site menu and the palette, so a
   site with no pages yet can still be published. Preview renders and shows the pages
   without publishing anything.
2. **Publish from the editor, not the control page.** Permission is `SITE_PUBLISHERS` on
   the worker, checked against the Cloudflare identity the ticket carries: only the account
   that owns the site may change what it serves. *Done*.
3. **git layer**: isomorphic-git working tree over the blob store (done locally),
   ngit/GRASP push, so a site has history and can be edited from two browsers.
4. **Lazy clone**: fetch only blobs absent from the local index. *Done at the repo level*
   (`pullRepo`); the same comparison should drive restoring a site's pages.

### One OAuth client per host you sign in on

A client's redirect URI is the host it belongs to, so a client works on exactly one host.
For the normal case that is one client, for `wiki3.ai`, created on `/wiki3/setup`:

| host | callback |
|---|---|
| `wiki3.ai` | `https://wiki3.ai/host/oauth-callback` |
| `wiki3-site-home.<subdomain>.workers.dev` | `https://wiki3-site-home.<subdomain>.workers.dev/host/oauth-callback` |

The setup page names clients after the host that created them (`Wiki3 Publish — wiki3.ai`)
and, in the list, puts the one whose callback matches the page first and marks it. Before
that they were all called "Wiki3 Publish", which is unhelpful once there are four of them:
the callback URI is the only thing that tells them apart. A client created before the rename
still works; it just has the old name.

An expert can also put the client id in Settings → Site publishing, which the extension
prefers over whatever the setup page saved — one place to look instead of two.

## Domains

Published sites answer on `<worker>.<subdomain>.workers.dev` unless a hostname is given.

*Implemented*: publish's Advanced panel takes **Custom domain** and **Zone** (both
remembered), and after the upload it looks the zone up (`GET /host/api/zone?name=…` →
`/zones?name=…`) and attaches the hostname with `PUT /accounts/{id}/workers/domains`
through `/host/api/worker-domain`. The status line and the result link then use
`https://<hostname>`; a failure there is reported but not fatal, because workers.dev
still answers.

The zone is whichever one is in the account — `wiki3.ai` here — so any subdomain of it
works (`test.wiki3.ai`). Two prerequisites live outside this code: the zone must be in the
Cloudflare account, and the OAuth client must be allowed to read zones and manage Worker
domains — the status line says so plainly when it is not.

This is the *legacy* path, from when a publish deployed a reader Worker per site. The site
now publishes into its own assets (see *One site, one editor, one action*), so a custom
domain is a `[[routes]]` block in the wrangler config rather than part of a publish.

Steps 1 and 3 are independent of 4; the reverse is not true, which is why git comes last.

## Where the site's content lives

Two layers, on purpose:

| Layer | What | How it changes |
| --- | --- | --- |
| App shell | `/lab`, `/repl`, `/static`, kernels, `index.html` | A deploy (`npx wrangler deploy` uploads `docs/`) |
| Content | `/wiki/*` and `/files/*` | **Publish**, from any browser, no deploy |

The worker asks the bucket before the asset store: `GET /site/current` names a tree
(`__site/current.json` in R2), the tree is fetched by its CID and verified against it, and
every path in it is served from the blob it names. Everything else falls through to
`[assets]`. That is why a published page is live in a second while a kernel or an
extension still needs a build.

The blob's hash is the response's `ETag`, so a page revalidates with a 304 instead of
being re-sent — and `x-site-cid` says which tree answered.

**Who may publish.** `SITE_PUBLISHERS` lists identities allowed to move the pointer:
`cf:<account id>` for a Cloudflare login, `nostr:<pubkey>` for a signed event. A write is
authorised by the caller's own Cloudflare session: the account that owns the site is the
account that can change it, and no other.

Empty means *unclaimed*. The first successful publish on a site that has published nothing
yet records its identity in `__site/owner.json`, and that account is the owner from then on.
That is what lets a one-click deployment work without anyone hunting for an account id, and
the window for it is only "deployed but never published". Set `SITE_PUBLISHERS` to fix the
owner up front or to allow more than one; delete `__site/owner.json` to reset a claim.

**Who is publishing.** Two credentials are accepted on every write, and they are checked in
the same place (`authorize()` in `blossom.js`):

| credential | how it arrives | what the server needs |
| --- | --- | --- |
| Cloudflare ticket | `Ticket <payload>.<hmac>`, minted at `/host/ticket` from an access token | `TICKET_SECRET`, and an OAuth client for the origin |
| Nostr key | `Nostr <base64 kind-24242 event>`, signed in the browser with `t=publish` | the key's `npub` in `SITE_PUBLISHERS` (`nostr:<npub>`), or a claim |

The key route is what makes a self-hosted site possible without an OAuth app, an API token or
a server secret: the editor signs each write locally, and the Worker only has to recognise the
key. A site can allow both (`cf:<account id>, nostr:<npub>`), and the editor prefers the
ticket when a session exists because that identity travels between browsers.

Keys are `nsec`/`npub` (NIP-19 bech32), can come from a NIP-07 extension, be pasted, or be
generated in the editor; the editor can also show the nsec so it can be carried to another
browser. The key lives in the origin's `localStorage`, so it is a credential *for this site*
— mint one per site rather than pasting the key you sign notes with.

**Undoing a publish.** The pointer is one object:

    npx wrangler r2 object delete wiki3-blossom/__site/current.json

The site reverts to what was deployed, and the blobs stay in the bucket (they are shared
with every published copy, so nothing is lost).

## What we learned

Things that cost a day each, in the order they were paid for.

**A Worker cannot serve its own assets on a `workers.dev` hostname *and* a zone route.**
Every path answers `error code: 1042`: the asset layer re-enters itself. Hence two
deployments, one bucket, two pointers, and a `TICKET_SECRET` on both. A site that does not
need a preview host is complete with one Worker on `workers.dev`.

**`run_worker_first = true` is load-bearing.** Without it the asset layer answers the relay,
blob and pointer routes before the Worker sees them, and publishing fails against 404s.

**Fields after a `[[table]]` belong to that table.** `workers_dev = true` written below
`[[r2_buckets]]` is read as `r2_buckets[0].workers_dev`, and wrangler only warns. Put
top-level keys above the first table.

**Browser storage is per origin, so there is one editing origin.** Two hosts that both run
the editor are two drives in two storages; they drift, and only one of them is the one you
published. So the editor belongs to the host readers use, and the second deployment exists
for the pointer, not for people.

**The ticket secret has to be on the host you publish from, and the same on both.** A ticket
is an HMAC the other side verifies, so it is one value in two deployments:

```bash
openssl rand -hex 32 | npx wrangler secret put TICKET_SECRET --config wrangler.draft.toml
# the same value again -- not a second one
openssl rand -hex 32 | npx wrangler secret put TICKET_SECRET --config wrangler.prod.toml
```

Missing it answers `503: TICKET_SECRET is not set on this server`, which reads as a broken
site rather than as a missing secret.

**A Cloudflare OAuth client belongs to one redirect URI**, so one client per host you sign in
on. Name them after the host: four clients called "Wiki3 Publish" cannot be told apart, and
the callback URI is the only field that distinguishes them.

**A popup opened from a timer is a popup the browser blocks.** Publishing after a save runs
from a debounce timer, so it cannot start a consent flow. Publish unattended only when the
tab already holds a session; otherwise say so, and let a click be the gesture.

**Going live should be a pointer copy.** A second full publish re-reads the drive, re-renders
and re-uploads, and puts whatever the drive holds now live rather than what was reviewed.
`POST /site/promote` costs one request and moves exactly the reviewed tree.

**`@lumino/widgets` in JupyterLite's shared scope is older than JupyterLab's.** It has no
`Menu.addGroup`. A plugin that throws in `activate` disables every feature it registers,
silently: read the console before believing a feature "does not work".

**Federated extensions must not bundle `apputils`.** Two copies mean two token identities,
and a dialog opened against the wrong one never appears. Take `showDialog`, `Dialog`,
`Notification` and `IStatusBar` from the shared scope, and expect `app.statusBar` to be
absent: inject `IStatusBar`, and fall back to joining
`#jp-main-statusbar .jp-StatusBar-Left`.

**Settings need a schema at `schemas/<package>/<plugin>.json`, copied by the build.** Without
it `settingRegistry.load()` rejects and the settings do not exist; with it they appear in the
Settings Editor and can be overridden per deployment in `overrides.json`.

**`showDialog` renders its body with React.** Passing a `document.createElement(...)` node
fails with `Minified React error #31` and the dialog shows buttons over nothing. Wrap the node
in a lumino `Widget` (`new Widget({ node })`), which is what the dialog expects.

**esbuild does not rewrite `new URL('*.wasm', import.meta.url)`** inside `minijinja-js`, so
the renderer needs `minijinja_js_bg.wasm` copied next to it, or it dies with
`WebAssembly.instantiate(): expected magic word`.

**Unhashed extension bundles go stale.** `"load": "index.js"` plus caching gives new HTML
with old JavaScript. Version what can be versioned (`/wiki3/engine.js?v=<ENGINE_VERSION>`)
and hard-reload when something "does not work" after a deploy.

**A template must not carry a deployment's values.** `SITE_PUBLISHERS`, `BLOB_PUBLIC_URL` and
the Worker name are per-deployment; leaving ours in the config the deploy button reads would
hand every new site an owner its own account cannot sign in as.

**Storing pages by hash is what makes the rest cheap.** An unchanged page is never re-uploaded,
a tree names the whole site in one sha256, and a publish is "upload what is missing, then
write one key". Everything above assumes that.
