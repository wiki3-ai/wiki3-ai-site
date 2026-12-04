# Deploy your own wiki3 site

A wiki3 site is a JupyterLite app running in a Cloudflare Worker, with the pages and
notebooks stored in an R2 bucket. You edit notebooks in the browser, and saving publishes
them: there is no build step between you and the site readers get.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/wiki3-ai/wiki3-ai-site)

The button needs a Cloudflare account and a GitHub or GitLab account. It does not need a
fork: Cloudflare copies this repository into **your** account, so you own the result and can
keep editing it there.

## What the button does

1. **Copies the repository** into your GitHub/GitLab account (you choose the name; this is
   the copy you keep).
2. **Reads `wrangler.toml`** — the template at the root of this repo — and provisions what it
   asks for: one R2 bucket (`wiki3-blossom`, renamed if you like) and one Worker. It is a
   plain `npx wrangler deploy`; there is no build, because `docs/` — the JupyterLite build —
   is committed.
3. **Deploys the Worker**, which serves the app, its API relay and the bucket.
4. **Asks for `TICKET_SECRET`**, which signs the short-lived ticket the editor presents
   after Cloudflare consent. Generate one:

   ```bash
   openssl rand -hex 32
   ```

   Anything long and random will do. It is the only thing you must supply.

When it finishes you have a working site at `https://<worker-name>.<your-subdomain>.workers.dev`
with this site's notebooks in it, and a working editor at `/lab`.

## Your first publish

Open `https://<your-worker>.workers.dev/lab`, edit a notebook, and save. The status bar
(bottom right, `Site`) says how much is waiting; to actually publish you need to connect the
site to your account, once:

1. **Site → Sign in to Cloudflare** (or press *Sign in* on the notification a save raises).
   Consent opens in a popup and lasts for this tab.
2. If no OAuth client exists yet, the editor says so and offers **Publisher setup**. That
   page needs a Cloudflare API token with **Account → OAuth Clients → Edit**; it creates the
   client, stores its public id in your browser, and creates nothing else. It is the one step
   that involves an API token, because Cloudflare needs an account-level role that a browser
   session cannot grant.
3. Publish. The first successful publish **claims the site** for your Cloudflare account: the
   Worker records your identity as `__site/owner.json` in the bucket and refuses anyone else
   from then on.

After that, saving a notebook publishes it. Sign-in is per tab, so a fresh tab asks once.

If you would rather fix the owner before the site is ever public, set `SITE_PUBLISHERS` to
`cf:<your account id>` as a Worker variable — `npx wrangler whoami` prints it — and the claim
step is skipped.

## Make it yours

| what | how |
|---|---|
| Pages and notebooks | Edit them in the deployed editor, or replace `files/` and rebuild |
| Look | `files/` has the notebooks; the site's chrome lives in `jupyterlite_wiki_addon/` (`wiki.css`, `wiki_index.html.j2`, `wiki_nav.html.j2`) |
| Your own domain | Add a `[[routes]]` block for the zone to `wrangler.toml` and redeploy — but see the note on two Workers below |
| Publishing rules | `SITE_PUBLISHERS` (who may), `DEFAULT_EXPIRE_SECONDS` (how long blobs live), `ALLOWED_PUBKEYS` (the Nostr write path) |

### Rebuilding from your own notebooks

The deploy needs no build, but the build is reproducible:

```bash
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
pip install -e ./vendor/jupyterlite-html-exporter   # the site's only renderer

npm --prefix jupyterlab-publish ci
npm --prefix jupyterlab-publish run build:prod
pip install --force-reinstall --no-deps ./jupyterlab-publish

rm -rf docs .jupyterlite.doit.db
jupyter lite build --contents files   # writes docs/
./build-engine.sh                     # writes docs/wiki3/engine.js
```

Then commit `docs/` and deploy. `README.md` has the full sequence, including the extension
rebuilds.

### Two hosts, and the 1042 loop

A Worker cannot serve its own assets both on a `workers.dev` hostname and on a zone route:
the asset layer re-enters itself and Cloudflare answers `error code: 1042`. A single-Worker
site therefore lives on `workers.dev`, or on a domain, but not both.

This repository ships that shape as two deployments — `wrangler.draft.toml` for the
`workers.dev` editor and `wrangler.prod.toml` for `wiki3.ai`, sharing one bucket and two
pointers (`__site/draft.json`, `__site/current.json`). You do not need it to start. Add it
only if you want a preview site that readers cannot see, and when you do, give both Workers
the same `TICKET_SECRET`.

## What it costs

Workers and R2 both have free tiers that a small site stays inside: R2 includes 10 GB of
storage and, unlike S3, no egress charge. R2 has to be enabled on the account once
(billing details, even for the free tier), and the deploy button cannot do that for you.

## When something goes wrong

| symptom | cause |
|---|---|
| `the ticket request failed (503: TICKET_SECRET is not set on this server)` | the secret is missing on the Worker you are signed in to — set it, and the same value on both Workers if you run two |
| `this site has a published tree but no publisher on record` | the site was published before the claim existed; set `SITE_PUBLISHERS` |
| The site shows the deployed pages, not your published ones | nothing has been published yet, or the publish failed — the status bar and the notification centre say which |
| `error code: 1042` on every path | the Worker has both a zone route and `workers_dev = true`; split it in two, or turn one off |
| The editor loads but a fresh tab cannot publish | sign-in is per tab; **Site → Sign in to Cloudflare** |
| An old extension bundle after an update | bundles load from unhashed filenames, so a cached copy can outlive a deploy — hard-reload |

`browser-origin/WIKI3-SITE.md` documents the request flow, and its *What we learned* section
collects the failures that cost time here.

## Removing it

Delete the Worker and the bucket from the Cloudflare dashboard; the repository in your
account is yours to keep or delete.
