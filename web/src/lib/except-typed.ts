// A Save's answer lands on a form that stayed open while it ran.

// Lists are the form's only values that aren't compared by identity.
function same(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  return a.length === b.length && a.every((entry, i) => entry === b[i]);
}

// The part of an answer the form may take: every field still holding what was
// sent. One edited since keeps the newer value, which then reads as unsaved
// (#5350). `sent` is the field as it stood when the request was made, not what
// went over the wire, so trimming on the way out is no edit.
export function exceptTyped<F extends object>(
  answer: Partial<F>,
  sent: F,
  now: F,
): Partial<F> {
  const keys = Object.keys(answer) as (keyof F)[];
  return Object.fromEntries(
    keys
      .filter((key) => same(sent[key], now[key]))
      .map((key) => [key, answer[key]]),
  ) as Partial<F>;
}
