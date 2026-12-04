# @wiki3-ai/jupyterlab-publish

The JupyterLab extension that turns the drive into the site: it renders a page per notebook,
keeps the pages in this browser, and publishes them to the site's Cloudflare account.

It is a federated extension of the JupyterLite app in this repository, so it is present in
the deployed site whether or not you build anything yourself.

## What an author sees

Saving a notebook is publishing. The rest of the surface exists for the cases where that is
not enough, and all of it is where JupyterLab already puts that kind of thing:

| where | what |
| --- | --- |
| status bar, right | `Site` — up to date, *n* pages to publish, publishing, or failed. Click to publish now. |
| **Site** menu | Publish the site · Preview the site · Open the published site · Sign in / Sign out · **Publishing identity…** · Promote the draft to live · Publisher setup · Site publishing settings |
| Command Palette → **Site** | the same commands |
| notification centre | results and failures, with the action that fixes them |
| Settings → **Site publishing** | `autoPublish`, `publishDelay`, `target`, `clientId`, `accountId`, `showDetails` |

The settings are a schema (`schema/plugin.json`), so they are editable per browser in the
Settings Editor and per deployment in `overrides.json` — not values hidden in `localStorage`.

## How it works

```
save ──► site-render.ts ──► site-cache.ts (OPFS, by hash) ──► site-publish.ts ──► engine
         renderer.js (the      "what this browser           publishes the tree      /wiki3/engine.js
          exporter fork)        holds"                       to the account          blobs + pointer
```

- **One renderer.** Pages come from `vendor/jupyterlite-html-exporter` through
  `labextension/render/renderer.js` — the same code that writes a downloaded page. A save
  renders the notebook, hands the exporter the site's template (`jupyterlite_wiki_addon` owns
  the markup), and stores the result.
- **Nothing is rendered at publish time.** A publish reads what saves already stored, uploads
  the blobs the server is missing, and moves one pointer. That is why publishing is fast and
  why it cannot disagree with what you reviewed.
- **The engine is loaded, not bundled.** `wiki3-publish.ts` imports
  `${origin}/wiki3/engine.js?v=<ENGINE_VERSION>`: the same module the control page uses, so
  the upload path exists once. Bump `ENGINE_VERSION` whenever the engine changes.
- **The UI takes its services from the shared scope.** `site-ui.ts` receives `apputils`,
  `@lumino/widgets` and `IStatusBar` from the federation scope; bundling a second copy of
  `apputils` would mean two token identities, and a dialog opened against the wrong one never
  appears.

### Two credentials, one publish path

A write is authorised either by a Cloudflare ticket (minted from a session, so it works from
any browser after consent) or by a **Nostr key** signing the action — `t=publish` for the
pointer, `t=upload` for blobs. `writeCredential()` in `browser-origin/public/blossom.js`
prefers the ticket and falls back to the key, which is what makes a site with no OAuth client
and no `TICKET_SECRET` publishable: the Worker only has to have the key's `npub` in
`SITE_PUBLISHERS`. The key can come from a NIP-07 extension, an `nsec` someone pastes, or one
generated here (`npub`/`nsec` are bech32, NIP-19).

`npm run check:nostr [host]` signs a `publish` for a throwaway key and expects the Worker to
refuse it — a 403 from the publisher list proves the event verified, which is the part that
is easy to get wrong. It needs `@noble/curves` (`npm i --no-save @noble/curves@2`).

### Promotion is not a publish

`Site → Promote the draft to live` posts to `/site/promote`, which copies the draft pointer to
the live one. It reads nothing, renders nothing and uploads nothing, so its cost does not
depend on the size of the site. `target: draft` in the settings is how a site is staged for it.

## Development

```bash
npm ci
npm run build:ts        # type-check + compile to lib/
npm run build:prod      # bundle, copy the settings schema, compile the renderer
npm run test            # site-render.mjs (rendering) + site-ux.mjs (the surface)
```

`build:prod` also copies `minijinja_js_bg.wasm` next to `renderer.js`: esbuild does not
rewrite the `new URL('*.wasm', import.meta.url)` inside `minijinja-js`, and without the copy
the renderer fails with `WebAssembly.instantiate(): expected magic word`.

The tests are assertions about source, not a browser harness: they check that saving
publishes, that a publish is debounced and serialised, that promotion stays a pointer copy,
that the UI stays JupyterLab's (no bespoke overlays or floating badges), and that the
settings schema ships.

### Including it in the site build

`jupyterlab-publish` is installed into the JupyterLite build from this repository
(`pip install -e ./jupyterlab-publish`), and `jupyter lite build` copies `labextension/` into
`docs/extensions/@wiki3-ai/jupyterlab-publish/`. See `README.md` at the root for the full
sequence, including the reinstall step that people miss.

## License

AGPL-3.0-only
