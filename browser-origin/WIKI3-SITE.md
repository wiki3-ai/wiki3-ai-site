# Publishing wiki3.ai sites from the notebook

Status: the seam and the notebook exporter exist; the round trip has not been run
inside a JupyterLite build yet.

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

Two candidates, and the choice matters more than it looks.

**Sätteri.** Parses Markdown/MDX in Rust. The npm package is a napi-rs native addon for
macOS/Linux/Windows; browsers are served by a separate optional package,
`@bruits/satteri-wasm32-wasi`, and that WASI runtime **requires `SharedArrayBuffer`,
i.e. the page must be cross-origin isolated** (`Cross-Origin-Opener-Policy: same-origin`
+ `Cross-Origin-Embedder-Policy: require-corp`). It is also pre-1.0, with breaking changes
on minor versions. For a JupyterLite page that pulls Pyodide and extensions from CDNs,
turning on COEP means every one of those resources needs CORP/CORS cooperation — a
deployment-wide risk for a Markdown parser. Worth doing only if Sätteri's plugin API is
what the site's content pipeline needs; otherwise the JS pipeline it is built on
(micromark / mdast / hast / rehype) does the same job in the browser today.

**JupyterLab's own renderers.** The notebook is already rendered on screen by
`@jupyterlab/rendermime`, including outputs, MIME bundles and widget outputs. Walking
`NotebookPanel.content.widgets` and serialising each cell's rendered DOM gives HTML that
matches what the author sees, with no second Markdown implementation and no COEP. The
cost is JupyterLab's CSS classes: the exported page needs a stylesheet (a small,
curated one, not all of JupyterLab) and widget outputs do not survive serialisation.

Recommendation: do the initial export with JupyterLab's renderers (it is the thing being
published, so it should look like itself), and keep Sätteri as an option for content
authored as Markdown outside notebooks. If Sätteri is wanted, the isolation requirement
gets decided as its own step, not smuggled in with publishing.

## History: git for the site

The site repo should be a real git repository so history, diffs and collaboration work.
Two layers:

- **git objects** via isomorphic-git in the browser, one repository per site, working
  tree backed by the blob store: a commit's tree references blob hashes, so a file that
  did not change is never re-fetched or re-hashed.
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
4. **git layer**: isomorphic-git working tree over the blob store, ngit/GRASP push, so a
   site has history and can be edited from two browsers.
5. **Lazy clone**: fetch only blobs absent from the local index.

Steps 1 and 3 are independent of 4; the reverse is not true, which is why git comes last.
