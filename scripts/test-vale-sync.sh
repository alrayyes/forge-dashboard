#!/usr/bin/env bash
# scripts/lint-prose.sh downloads Vale's style packages. One failed download
# must not turn the prose check red, and a download that keeps failing must say
# so instead of surfacing as a prose error. Run the script in a scratch
# repository with a stubbed scripts/vale.sh.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)

failed=0
fail() {
  echo "FAIL: $1"
  failed=1
}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# repo <failures>: a scratch repository whose `vale sync` fails that many times,
# then creates the two style folders. Each sync adds a line to $repo/syncs.
repo() {
  local dir="$work/repo"
  rm -rf "$dir" && mkdir -p "$dir/scripts"
  cp "$root/scripts/lint-prose.sh" "$dir/scripts/"
  cat >"$dir/scripts/vale.sh" <<STUB
#!/usr/bin/env bash
cd "\$(dirname "\$0")/.."
if [ "\$1" = sync ]; then
  echo sync >>syncs
  [ "\$(wc -l <syncs)" -gt $1 ] || { echo "could not fetch a package"; exit 1; }
  mkdir -p styles/Google styles/proselint
fi
STUB
  chmod +x "$dir/scripts/vale.sh"
  echo '# Page' >"$dir/page.md"
  git -C "$dir" init -q
  git -C "$dir" add page.md
  echo "$dir"
}

run() { VALE_SYNC_DELAY=0 bash "$1/scripts/lint-prose.sh" 2>&1 || echo "exit=$?"; }
syncs() { if [ -f "$1/syncs" ]; then wc -l <"$1/syncs" | tr -d ' '; else echo 0; fi; }

dir=$(repo 2)
out=$(run "$dir")
case "$out" in *exit=*) fail "a download that recovers should pass: $out" ;; esac
[ "$(syncs "$dir")" = 3 ] || fail "expected 3 tries before success, got $(syncs "$dir")"

dir=$(repo 99)
out=$(run "$dir")
case "$out" in *exit=*) ;; *) fail "a download that keeps failing should fail: $out" ;; esac
case "$out" in *"Couldn't download Vale's style packages"*) ;; *) fail "the failure should name the download: $out" ;; esac
case "$out" in *"Checking:"*) fail "no prose should be checked without the styles: $out" ;; esac
[ "$(syncs "$dir")" = 5 ] || fail "expected 5 tries, got $(syncs "$dir")"

dir=$(repo 99)
mkdir -p "$dir/styles/Google" "$dir/styles/proselint"
out=$(run "$dir")
case "$out" in *exit=*) fail "present styles should pass: $out" ;; esac
[ "$(syncs "$dir")" = 0 ] || fail "present styles should not be downloaded again"

exit "$failed"
