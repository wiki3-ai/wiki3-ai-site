# wiki3.ai — a notebook site you publish from the browser

The source of <https://wiki3.ai>, and of the machinery that makes it publishable.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/wiki3-ai/wiki3-ai-site)

The site is a [JupyterLite](https://jupyterlite.readthedocs.io/) build that runs in a
Cloudflare Worker. The app — the Lab, the kernels, the extensions — is build output in
`docs/`, deployed with the Worker. The **pages and notebooks are content**: they live in an
R2 bucket, are written by the editor in the browser, and are published by pointing the site
at a tree that is already in the bucket.

So there are two things you can do with this repository:

* **Read or edit the site.** <https://wiki3.ai/lab> is the editor. Saving a notebook renders
  its page, stores it in the browser and publishes it. No build, no commit, no CI.
* **Run one of your own.** The Deploy to Cloudflare button at the top of
  [`DEPLOY.md`](DEPLOY.md) copies this repository into your account, provisions the bucket
  and deploys the Worker; then you edit in the browser the same way.

```text
    edit ──► render + store (this browser) ──► publish ──► R2 blobs
                                                   │
                                                   └──► __site/current.json  ◄── served site
```

## Publishing, as an author sees it

| where | what it says |
| --- | --- |
| status bar, bottom right | `Site` up to date · *n* pages to publish · publishing · failed — click to publish now |
| **Site** menu | publish, preview, open, sign in/out, publishing identity, promote, setup, settings |
| Command Palette → **Site** | the same commands |
| notification centre | what was published or what failed, with the action to take |
| Settings → **Site publishing** | publish after saving, quiet time, which site a publish updates, client id, account id, logging |

Saving publishes. Everything else is for the cases where that is not enough: `Preview`
renders and shows the pages without publishing, and `Promote the draft to live` makes the
live site serve the draft's tree — one pointer copy, no rendering, no uploads.

Publishing is authorised by one of two identities: a **Nostr key** (pasted as an `nsec`,
generated, or supplied by a NIP-07 extension — the site only needs its `npub`) or your
**Cloudflare account** (OAuth via `/wiki3/setup`). The key route needs no OAuth client and no
`TICKET_SECRET`; `Site → Publishing identity…` says which one is in force.
`browser-origin/WIKI3-SITE.md` documents both, the two deployments, and the traps.

## Repository layout

| Path | Contents |
| --- | --- |
| `files/` | Source notebooks, incl. `owners/` and `notebooks/` subfolders |
| `docs/` | **Build output** — `jupyter lite build`, committed, deployed as the Worker's assets |
| `docs/wiki3/` | The publish engine (`engine.js`, built by `build-engine.sh`) and its config |
| `wiki3-site/` | The Worker: `/host/api/*` relay, `/blossom/*` blob store, `/site/*` pointers, site serving |
| `browser-origin/` | The engine and its modules, plus the prototype Worker that served a site from an open tab |
| `jupyterlab-publish/` | The JupyterLab extension: rendering, the Site menu, the status bar, the publish commands |
| `jupyterlite_wiki_addon/` | The site's chrome: nav template, index template, `wiki.css`, the exporter templates |
| `jupyter_lite_config.json`, `jupyter-lite.json` | Build and runtime config (app name/version, Pyodide URL, settings overrides) |
| `overrides.json`, `anywidget.json` | JupyterLab setting overlays copied into the build |
| `vendor/jupyterlite-html-exporter` | Git submodule — the site's **only** renderer (MathJax, Shiki, minijinja) |
| `ai-sdk-chat-kernel/`, `built-in-ai-chat-kernel/`, `webllm-chat-kernel/`, `built-in-ai-webllm-kernel/` | Git submodules — chat kernels (the last is not part of the published site) |
| `cell-run-button/` | First-party extension |
| `wrangler.toml` | The **template** the Deploy to Cloudflare button uses |
| `wrangler.draft.toml`, `wrangler.prod.toml` | **Our** two deployments — same code, one bucket, two pointers |
| `package.json`, `.dev.vars.example` | What the deploy button reads for binding descriptions and secrets |
| `DEPLOY.md` | One-click deployment, and what to do after it |
| `.github/workflows/static.yml` | The retired GitHub Pages deploy (see *GitHub Pages* below) |

## Building the site

Only needed when you change something that is compiled into `docs/` — a kernel, an
extension, the renderer, or `files/`. Editing notebooks in the deployed editor needs none of
this.

- Python 3.12+
- Node.js **22.12 or newer** — `ai-sdk-chat-kernel` declares
  `"engines": {"node": "^22.12.0 || ^24.0.0 || >=26.0.0"}`, so Debian/conda Node 20 is too old
  for its labextension build
- `git` with submodule support, `npm`, and `corepack` (for `pnpm`)

```bash
git submodule update --init --recursive
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
pip install -e ./vendor/jupyterlite-html-exporter
```

The renderer is the fork in `vendor/jupyterlite-html-exporter`, and it is the site's only
renderer: a downloaded page and a published page come from the same code. It is not on PyPI,
so install it from the submodule and keep it that way — a PyPI release would shadow it and
pages would start being built by a different renderer.

1. **Rebuild extension bundles when a submodule or extension changes.** `labextension/` is not
   committed, and `hatch-jupyter-builder` is configured with `skip-if-exists`, so a leftover
   `labextension/` is packaged *silently* instead of being rebuilt. Delete it first:

   ```bash
   for d in ai-sdk-chat-kernel cell-run-button jupyterlab-publish; do
       rm -rf "$d"/lib "$d"/dist "$d"/labextension
       (cd "$d" && npm ci && npm run build:prod)
   done
   ```

   `jupyterlab-publish`'s `build:prod` also compiles the renderer into `labextension/render/`
   (`renderer.js` plus the minijinja `.wasm`), which is how the site gets the exporter's code
   without a second implementation.

2. **Reinstall the local packages** so `jupyter lite build` picks up the fresh bundles (it
   reads labextensions and kernelspecs from the installed packages, not the source folders):

   ```bash
   pip install --force-reinstall --no-deps \
       ./ai-sdk-chat-kernel ./built-in-ai-chat-kernel ./webllm-chat-kernel \
       ./cell-run-button ./jupyterlab-publish ./vendor/jupyterlite-html-exporter .
   ```

3. **Build the site** (the `doit` database caches stale state, so remove it):

   ```bash
   rm -rf docs .jupyterlite.doit.db
   jupyter lite build --contents files
   ./build-engine.sh          # docs/wiki3/engine.js, from browser-origin/public
   ```

   `build-engine.sh` has to run *after* the lite build: the build rewrites `docs/`, and the
   engine is the one file in it that is bundled from TypeScript-free source in
   `browser-origin/public/`.

### Verifying a build

```bash
# app version and the extensions that made it into the build
python -c "import json;d=json.load(open('docs/jupyter-lite.json'))['jupyter-config-data'];print(d['appVersion'],[e['name'] for e in d['federated_extensions']])"

# the AI SDK kernel bundle should contain the current provider ids (expect a non-zero count)
grep -c "browser-ai/core" docs/extensions/@wiki3-ai/ai-sdk-chat-kernel/index.js

# the publish extension's settings schema must be present, or its settings vanish silently
test -f docs/extensions/@wiki3-ai/jupyterlab-publish/schemas/@wiki3-ai/jupyterlab-publish/plugin.json && echo schema ok

# submodules should be at the intended commits
git submodule status
```

## Deploying

Three configurations, with different jobs:

```bash
npx wrangler deploy                                  # the template (a new site; not ours)
npx wrangler deploy --config wrangler.draft.toml     # our editor host (workers.dev)
npx wrangler deploy --config wrangler.prod.toml      # readers (wiki3.ai and www)
```

The two of ours are one build, one bucket, and two pointers: `__site/draft.json` on the
`workers.dev` host and `__site/current.json` on a zone host, chosen by hostname in
`content.js`. Both hold the **same** `TICKET_SECRET`, because a ticket signed by one is
checked by the other:

```bash
openssl rand -hex 32 | npx wrangler secret put TICKET_SECRET --config wrangler.draft.toml
# the same value, not a second one
openssl rand -hex 32 | npx wrangler secret put TICKET_SECRET --config wrangler.prod.toml
```

`bin/` does not exist on purpose: the commands above are the deployment.

The `Dockerfile` performs the build (`uv pip install` + `jupyter lite build`) and serves the
result with `jupyter lite serve`, for a local look at the static site: `docker build -t
wiki3-site .`.

## GitHub Pages (retired)

`.github/workflows/static.yml` deploys `docs/` to GitHub Pages from a `gh-pages` branch. The
site no longer lives there — it is the Worker described above — and the Pages site is
unpublished. The workflow is left in place but does nothing unless Pages is enabled again:

```bash
git add -A && git commit -m "Fresh build"
git push origin main
git push --force origin main:gh-pages
```

## Caching after a release

Extension bundles load from **unhashed** filenames: every `@wiki3-ai/*` extension in
`docs/jupyter-lite.json` uses `"load": "index.js"`. A browser, or an edge, can therefore hold
an old bundle after a deploy and pair it with new HTML. The publish engine avoids this by
loading `/wiki3/engine.js?v=<version>` (`ENGINE_VERSION` in
`jupyterlab-publish/src/wiki3-publish.ts`) — bump it whenever the engine changes.

If you suspect a stale bundle, check what the server serves:

```bash
curl -sI https://wiki3.ai/extensions/@wiki3-ai/jupyterlab-publish/index.js | grep -i -E 'last-modified|cache-control'
```

…and hard-reload the browser (**DevTools → Application → Clear site data**, or a private
window). The durable fix is content-hashed bundles; the kernel repos still need it.

## Notes

- `jupyter_lite_config.json` / `jupyter-lite.json` pin the Pyodide CDN URL
  (`https://cdn.jsdelivr.net/pyodide/v314.0.6/full/pyodide.mjs`). Update it together with
  `jupyterlite-pyodide-kernel`; confirm the version with
  `python -c "import jupyterlite_pyodide_kernel.constants as c; print(c.PYODIDE_CDN_URL)"`.
- `.github/secret_scanning.yml` excludes `docs/extensions/**` from secret scanning. Bundled
  third-party code contains key-shaped identifiers (for example Transformers.js' class name
  `Mistral3ForConditionalGeneration` matches the `mistral_ai_api_key` pattern) that otherwise
  block pushes.
- Submodules are configured with `ignore = dirty` so local `node_modules`/`labextension`
  output does not show the parent repo as modified.
- The publishing engine is plain ES modules in `browser-origin/public/` and is loaded at
  runtime by both the control page and the editor extension. It has no build of its own beyond
  `esbuild`; see `build-engine.sh`.
- `browser-origin/WIKI3-SITE.md` holds the design and a **What we learned** section: 1042,
  ticket secrets, per-origin storage, popup blocking, `lumino`'s missing `addGroup` and the
  rest of the things that cost time here.

## License

Copyright Fovi LLC (<https://fovi.com/>, mailto:jim@fovi.com>)

The original source code in this repository is licensed under the [GNU Affero General Public
License v3.0](https://spdx.org/licenses/AGPL-3.0-only.html); a copy is in `LICENSE`. Content
by other creators, copied here under other licenses, remains under those licenses.
