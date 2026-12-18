// Stable rows (#710): the order the board shows and the diff between what is
// shown and what the server last sent. Lives in data/ because the row holds
// and the rows feature both use it (#5182).

export const SORT_OPTIONS = ['', 'created', 'repo'] as const;

interface SortableItem {
  forge: string;
  repo: string;
  number: number;
  createdAt: string;
}

// '' (Last activity) keeps the order the server sent, which already is
// updatedAt descending. The other two sort on fields that don't change
// when someone comments, so a row only moves when the sort does.
export function sortItems<T extends SortableItem>(
  items: T[],
  sort: string | undefined,
): T[] {
  if (sort === 'created')
    return [...items].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  if (sort === 'repo')
    return [...items].sort(
      (a, b) =>
        a.repo.localeCompare(b.repo) ||
        a.forge.localeCompare(b.forge) ||
        a.number - b.number,
    );
  return items;
}

export function itemKey(item: {
  forge: string;
  repo: string;
  number: number;
}): string {
  return `${item.forge}:${item.repo}#${item.number}`;
}

export interface ListDiff {
  added: number;
  removed: number;
  moved: number;
  // Rows present on both sides whose own content differs: the row's key
  // mapped to the names of the fields that differ. updatedAt is never one.
  changed: Map<string, string[]>;
}

// Rows that aren't part of the longest run still in the same relative
// order are the ones that moved: one PR jumping to the top counts once,
// not as everything it jumped over.
function movedCount(shown: string[], latest: string[]): number {
  const index = new Map(latest.map((key, i) => [key, i]));
  const sequence = shown
    .map((key) => index.get(key))
    .filter((i): i is number => i !== undefined);
  const best: number[] = [];
  let longest = 0;
  for (let i = 0; i < sequence.length; i++) {
    best[i] = 1;
    for (let j = 0; j < i; j++)
      if (sequence[j] < sequence[i]) best[i] = Math.max(best[i], best[j] + 1);
    longest = Math.max(longest, best[i]);
  }
  return sequence.length - longest;
}

// updatedAt is left out of "changed": it moves on every touch, and the
// row's own relative-time text is refreshed along with any real change.
function changedFields(before: object, after: object): string[] {
  const a = before as Record<string, unknown>;
  const b = after as Record<string, unknown>;
  const names = new Set([...Object.keys(a), ...Object.keys(b)]);
  names.delete('updatedAt');
  return [...names].filter(
    (n) => JSON.stringify(a[n]) !== JSON.stringify(b[n]),
  );
}

export function diffItems<T extends SortableItem>(
  shown: T[],
  latest: T[],
): ListDiff {
  const shownKeys = shown.map(itemKey);
  const latestByKey = new Map(latest.map((item) => [itemKey(item), item]));
  const shownSet = new Set(shownKeys);
  const changed = new Map<string, string[]>();
  for (const item of shown) {
    const next = latestByKey.get(itemKey(item));
    const fields = next ? changedFields(item, next) : [];
    if (fields.length) changed.set(itemKey(item), fields);
  }
  return {
    added: latest.filter((item) => !shownSet.has(itemKey(item))).length,
    removed: shownKeys.filter((key) => !latestByKey.has(key)).length,
    moved: movedCount(shownKeys, latest.map(itemKey)),
    changed,
  };
}
