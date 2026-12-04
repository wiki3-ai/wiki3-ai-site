#!/usr/bin/env bash
# Build the publish engine into the site.
#
# The engine is plain ES modules in browser-origin/public, loaded in the page by both the
# control page and the JupyterLite extension. It ships as one file at /wiki3/engine.js
# because the extension is a federated bundle and cannot import across the two.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
out="$here/docs/wiki3"

mkdir -p "$out"

# esm.sh imports (secp256k1, used only when a session has no Cloudflare ticket) stay
# external: they are resolved by the browser at runtime, not by this build.
"$here/jupyterlab-publish/node_modules/.bin/esbuild" "$here/browser-origin/public/engine.js" \
  --bundle \
  --format=esm \
  --target=es2022 \
  --minify \
  --external:'https://*' \
  --outfile="$out/engine.js"

echo "engine → docs/wiki3/engine.js ($(wc -c < "$out/engine.js") bytes)"
