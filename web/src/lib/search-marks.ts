// Where a search term matched, so a search marks exactly what it matched (#8468).
// Every search's matcher and marker read from here: a part matches when it has a
// range.

/** A match as [start, end) positions in the text. */
export type Range = [number, number];

// Lower-casing can lengthen a letter ("İ"), so each position in the lowered
// text remembers the position it came from.
function lower(text: string) {
  let low = '';
  const from: number[] = [];
  let at = 0;
  for (const letter of text) {
    const next = letter.toLowerCase();
    for (let i = 0; i < next.length; i++) from.push(at);
    low += next;
    at += letter.length;
  }
  from.push(at);
  return { low, from };
}

/** Every occurrence of the term in the text, whatever the case of either. */
export function textMarks(text: string, term: string): Range[] {
  const wanted = term.toLowerCase();
  if (!wanted) return [];
  const { low, from } = lower(text);
  const ranges: Range[] = [];
  for (
    let at = low.indexOf(wanted);
    at >= 0;
    at = low.indexOf(wanted, at + wanted.length)
  )
    ranges.push([from[at], from[at + wanted.length]]);
  return ranges;
}

/**
 * A number typed as `41` or `#41` matches the numbers that start with it, and
 * marks that start of the number's digits.
 */
export function numberMarks(number: number, term: string): Range[] {
  const digits = /^#?(\d+)$/.exec(term.trim())?.[1];
  return digits && String(number).startsWith(digits)
    ? [[0, digits.length]]
    : [];
}

/** The marks within [from, to) of a text, counted from `from`. */
export function sliceMarks(ranges: Range[], from: number, to: number): Range[] {
  return ranges
    .filter(([start, end]) => start < to && end > from)
    .map(([start, end]) => [
      Math.max(start, from) - from,
      Math.min(end, to) - from,
    ]);
}

/** The text cut into the runs a marker draws. */
export function markSegments(text: string, ranges: Range[]) {
  const segments: { text: string; marked: boolean }[] = [];
  let end = 0;
  for (const [from, to] of ranges) {
    if (from > end)
      segments.push({ text: text.slice(end, from), marked: false });
    segments.push({ text: text.slice(from, to), marked: true });
    end = to;
  }
  if (end < text.length || segments.length === 0)
    segments.push({ text: text.slice(end), marked: false });
  return segments;
}
