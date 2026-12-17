#!/usr/bin/env bash
# Build the PWA locally and ship it to Vercel as a prebuilt static deployment (Build Output API v3).
# COOP/COEP go only on /e/* and /wallet (the browser Fiber node needs SharedArrayBuffer there).
set -euo pipefail
cd "$(dirname "$0")/../packages/web"
export VITE_DORO_API=${VITE_DORO_API:-https://doro.201-18-198-162.sslip.io}
pnpm exec tsc -p .
pnpm exec vite build
rm -rf .vercel/output && mkdir -p .vercel/output
cp -R dist .vercel/output/static
cp ../../deploy/vercel-config.json .vercel/output/config.json
# The demo film is served from the site itself (it is too large for the git repo): /film/doro-film.mp4
FILM=${DORO_FILM:-../../../../marketing/doro-film/doro-film-v2.mp4}
if [ -f "$FILM" ]; then mkdir -p .vercel/output/static/film && cp "$FILM" .vercel/output/static/film/doro-film.mp4; else echo "note: no film at $FILM, /film/doro-film.mp4 not deployed"; fi
[ -f .vercel/project.json ] || vercel link --yes --project doro-fiber >/dev/null
vercel deploy --prebuilt --prod --yes 2>&1 | grep -E "Production|Aliased|rror" | tail -3
# Vercel compresses on first request; the ~16 MB browser-node chunk takes ~50 s cold and ~5 s once the edge has it.
# Warm the edge cache for brotli and gzip so the first visitor doesn't pay that.
for f in dist/assets/fiber-*.js; do
  for enc in br gzip; do
    curl -s -o /dev/null -w "warm $(basename "$f") $enc %{time_total}s\n" -H "Accept-Encoding: $enc" "https://doro-fiber.vercel.app/assets/$(basename "$f")"
  done
done
