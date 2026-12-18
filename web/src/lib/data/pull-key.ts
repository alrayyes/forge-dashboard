export function sameAddress(
  wanted: { forge: string; repo: string; number: number },
  p: { forge: string; repo: string; number: number },
) {
  return (
    p.forge === wanted.forge &&
    p.number === wanted.number &&
    p.repo.toLowerCase() === wanted.repo.toLowerCase()
  );
}

export function prKey(item: {
  forge: string;
  repo: string;
  number: number;
}): string {
  return `${item.forge}:${item.repo}#${item.number}`;
}

// A stable, DOM-safe id derived from a PR's own key — used to find a
// just-re-rendered action button again after prBoard.render()
// has built every row's controls anew, so a click handler can move
// focus to it, and to tie a locked button to its reason. Two keys never
// share one: the key's separators (`forge:owner/repo#number`) become `-`,
// and everything else that isn't a letter or digit, `-` included, is spelled
// out behind a `_`, so `o/r.js` and `o/r-js` stay apart.
export function domSafeId(key: string): string {
  return key.replace(/[^a-zA-Z0-9]/gu, (c) => {
    if (c === ':' || c === '/' || c === '#') return '-';
    if (c === '_') return '__';
    if (c === '-') return '_h';
    if (c === '.') return '_d';
    return `_x${c.codePointAt(0)?.toString(16)}_`;
  });
}

// The details dialog's footer is built by the row's own builders, so the
// same ids would be on the page twice. While the footer is being built
// Dashboard.svelte's idScope is this prefix, and every id a builder makes or looks
// up starts with it; the builders keep the value they were built with,
// so a click finds the right one later (#943).
export const DIALOG_ID_SCOPE = 'dlg-';
