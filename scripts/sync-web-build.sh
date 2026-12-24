#!/usr/bin/env bash
# Merges web/build (SvelteKit's adapter-static output) into
# internal/api/static, which //go:embed all:static reads at compile time.
# A plain `cp -a` merge, not a mirror: internal/api/static also holds tracked
# static files (the manifest, icons, the service worker) that this must never
# delete. The build's own files are gitignored on the receiving end, so a merge
# here is always safe to rerun.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [ ! -d web/build ]; then
  echo "sync-web-build.sh: web/build doesn't exist -- run 'bun --cwd web run build' first" >&2
  exit 1
fi

cp -a web/build/. internal/api/static/
