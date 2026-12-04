# Publishing wiki3.ai sites from the notebook

Status: the seam, the notebook exporter and in-browser git (commit, pack, publish,
lazy pull) work on the control page. Next: custom domains (wiki3.dev for testing), then
the round trip inside a JupyterLite build.

The goal is one button in wiki3.ai that turns the notebooks you are looking at into a
static site, stored as content-addressed blobs, with a git history, and served from a
URL that outlives the tab.

## What already exists

`browser-origin` can already do the storage half:

| Piece | Where | State |
| --- | --- | --- |
| Content-addressed store in the tab (OPFS, SHA-256 keys, lazy reads) | `public/blobs.js` | done |
| Blob server (BUD-01/02/06/11/12, R2) on `/blossom` | `blossom.js`, `blossom-r2.js` | done |
| Writes authorised by the Cloudflare session (`Ticket`) | `/blossom/ticket` | done |
| Publish as `path -> sha256` manifest + reader Worker | `public/manifest.js`, `public/publish.js` | done |
| Site survives closing the tab (bytes in R2, reader on the edge) | Cloudflare | done |
| Handing a generated site to the tab | `window.postMessage({type:"wiki3-mount"})` | done |

The last row is the integration seam: whatever generates the HTML posts
`{type:"wiki3-mount", files:[{path, text} | {path, base64}]}` to the control page, which
mounts it in the store and serves/publishes it like any dragged folder. `?allow=<origin>`
widens the accepted senders beyond the page's own origin.

## Generating the HTML

Sätteri was considered and dropped: the npm package is a napi-rs native addon, and the
browser path (`@bruits/satteri-wasm32-wasi`) needs `SharedArrayBuffer`, so the whole
JupyterLite page would have to be cross-origin isolated — a deployment-wide change for a
Markdown parser. It is also pre-1.0.

The decision is to render with the renderer we already have: `@jupyterlab/rendermime`,
the same one that drew the notebook on screen. `jupyterlab-publish/src/notebook-html.ts`
walks the cells and serialises markdown, stream/error output, MIME bundles and images,
with one small stylesheet instead of a full JupyterLab theme.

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

## Phases

1. **Export the open notebook to HTML** in the extension, and post it to the control
   page via `wiki3-mount`. Verify by publishing that page.
   *Implemented* in `jupyterlab-publish/src/notebook-html.ts` (cells → HTML through the
   panel's rendermime, one small stylesheet, source `.ipynb` alongside) and
   `notebook-publish.ts` / `wiki3-host.ts` (open the page, wait for `wiki3-ready`, post).
   Command: **Publish notebook to wiki3 (browser)**. Needs a run inside a real
   JupyterLite build to confirm the rendermime walk against live widgets.
2. **Export the whole notebook directory** (or a chosen subset) into a site: index page,
   one HTML page per notebook, assets from the files it references.
3. **Publish from wiki3.ai itself**: its own OAuth client + redirect (`wiki3.ai`), so the
   button does not need the control page.
4. **git layer**: isomorphic-git working tree over the blob store (done locally),
   ngit/GRASP push, so a site has history and can be edited from two browsers.
5. **Lazy clone**: fetch only blobs absent from the local index. *Done at the repo level*
   (`pullRepo`); the same comparison should drive restoring a site's pages.

## Domains

Published sites answer on `<worker>.<subdomain>.workers.dev` unless a hostname is given.

*Implemented*: publish's Advanced panel takes **Custom domain** and **Zone** (both
remembered), and after the upload it looks the zone up (`GET /host/api/zone?name=…` →
`/zones?name=…`) and attaches the hostname with `PUT /accounts/{id}/workers/domains`
through `/host/api/worker-domain`. The status line and the result link then use
`https://<hostname>`; a failure there is reported but not fatal, because workers.dev
still answers.

Testing is on **wiki3.dev**, so `Zone` defaults to it and any subdomain works
(`test.wiki3.dev`). Two prerequisites live outside this code: the zone must be in the
Cloudflare account, and the OAuth client must be allowed to read zones and manage worker
domains — the status line says so plainly when it is not.

Steps 1 and 3 are independent of 4; the reverse is not true, which is why git comes last.
