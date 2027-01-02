// What makes two label names the same label. A leaf module: the Label filter
// and the label colours both need it, and neither may import the other.

// A label's name as the filter keys it: trimmed and lower-cased, with control
// characters (a line break, a tab) turned into a space, so a name can never
// split into two picks. The page matches items on this too, so such a label
// still matches itself.
export function labelKey(name: string): string {
  return name
    .replace(/\p{Cc}+/gu, ' ')
    .trim()
    .toLowerCase();
}

// A label name split at its last slash, as the forge's scoped labels are
// ("kind/bug" is scope "kind/", value "bug"), so the scope can be drawn muted.
// A name with no scope, or nothing after the slash, is all value.
export function labelParts(name: string): { scope: string; value: string } {
  const at = name.lastIndexOf('/');
  if (at <= 0 || at === name.length - 1) return { scope: '', value: name };
  return { scope: name.slice(0, at + 1), value: name.slice(at + 1) };
}
