// Keys for a keyed each over a list that may name one thing twice, which an
// each refuses: the second takes a number after it.

export function uniqueKeys(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const nth = seen.get(name) ?? 0;
    seen.set(name, nth + 1);
    return `${nth}:${name}`;
  });
}
