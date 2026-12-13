#!/usr/bin/env bash
# Draws the install icons (#6846) from the one source drawing,
# internal/api/static/favicon.svg. Run it after changing that file, then
# compress the results losslessly and commit them. Needs rsvg-convert.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

source_svg=internal/api/static/favicon.svg
out=internal/api/static/icons
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# A launcher cuts its own shape out of a maskable icon, and iOS rounds the
# touch icon itself, so these two need a square background to the edges and the
# drawing inside the middle 80% circle (https://web.dev/articles/maskable-icon).
{
	echo '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">'
	echo '<rect width="24" height="24" fill="#101826"/>'
	echo '<g transform="translate(12 12) scale(0.85) translate(-12 -12)">'
	sed '/<svg/d; /<\/svg>/d; /<rect/d' "$source_svg"
	echo '</g></svg>'
} >"$work/full-bleed.svg"

render() {
	rsvg-convert --width "$2" --height "$2" --output "$out/$3" "$1"
}

render "$source_svg" 192 icon-192.png
render "$source_svg" 512 icon-512.png
render "$work/full-bleed.svg" 512 icon-maskable-512.png
render "$work/full-bleed.svg" 180 apple-touch-icon.png
