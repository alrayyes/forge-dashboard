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
 * Whether textMarks would mark anything, without working out where. Filtering
 * asks this of every row (#8710).
 */
export function hasText(text: string, term: string): boolean {
  const wanted = term.toLowerCase();
  if (!wanted) return false;
  // Only Σ lower-cases by its place in a word, so the whole text at once can
  // differ from textMarks' letter at a time.
  if (text.includes('Σ')) return textMarks(text, term).length > 0;
  return text.toLowerCase().includes(wanted);
}

/** The digits of a term that names a number, `41` or `#41`. */
export function numberTerm(term: string): string | undefined {
  return /^#?(\d+)$/.exec(term.trim())?.[1];
}

/**
 * A number typed as `41` or `#41` matches the numbers that start with it, and
 * marks that start of the number's digits.
 */
export function numberMarks(number: number, term: string): Range[] {
  const digits = numberTerm(term);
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
