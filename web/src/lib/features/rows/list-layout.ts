import { forgeLabelOf } from '#lib/data/forges.js';
import * as Stacks from '#lib/data/stacks.js';
import { itemKey, repoKey } from '#lib/filters.js';
import { groupSameTitle, type TitledItem } from '#lib/same-title.js';

// What the list holds, in the order it is drawn: rows and whole stacks, flat or
// under group headings, and which page holds a row. `Stacks.pagesOf` does the
// splitting into pages. The board makes the elements.

export type ListEntry<T> = Stacks.Entry<T>;

export interface ListGroup<T> {
  /** What the group is ordered by: the repository or the forge's name. */
  name: string;
  /** The forge and repository of the group's first row. */
  forge: string;
  repo: string;
  /** The rows that matched, whatever else a stack brings with it. */
  count: number;
  entries: ListEntry<T>[];
}

/** The entries for the rows that matched. `all` is every row the board holds,
 * which is where a stack's other members come from. `sameTitle` also gathers
 * one bot's update in several repositories, which the Bots page does in its
 * flat list only. */
export function listEntries<T extends Stacks.StackItem>(
  matched: T[],
  all: T[],
  stacked: boolean,
  sameTitle = false,
): ListEntry<T>[] {
  if (!stacked) return matched.map((item) => ({ kind: 'single', item }));
  const entries = Stacks.arrange(matched, all);
  if (!sameTitle) return entries;
  // Pull requests all carry a title and an author; issues never get here.
  return groupSameTitle(
    entries as ListEntry<T & TitledItem>[],
  ) as ListEntry<T>[];
}

/** The matched rows grouped by repository or by forge, alphabetically. A forge
 * sorts by the name it is shown by, which is what a screen reader announces. */
export function listGroups<T extends Stacks.StackItem>(
  matched: T[],
  all: T[],
  by: 'repo' | 'forge',
  stacked: boolean,
): ListGroup<T>[] {
  const keyOf = (item: T) =>
    by === 'forge' ? forgeLabelOf(item.forge) : repoKey(item.forge, item.repo);
  const groups = new Map<string, T[]>();
  for (const item of matched) {
    const key = keyOf(item);
    const rows = groups.get(key);
    if (rows) rows.push(item);
    else groups.set(key, [item]);
  }
  return Array.from(groups, ([key, rows]) => ({
    // The repository's own name, so a "forge:" prefix on its key never
    // changes the order on screen.
    name: by === 'forge' ? key : rows[0].repo,
    forge: rows[0].forge,
    repo: rows[0].repo,
    count: rows.length,
    entries: listEntries(rows, all, stacked),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The number of the page, counting from one, that holds the row with this
 * key, or zero. */
export function pageHolding<T extends Stacks.StackItem>(
  pages: ListEntry<T>[][],
  key: string,
): number {
  const holds = (entry: ListEntry<T>) =>
    entry.kind === 'single'
      ? itemKey(entry.item) === key
      : entry.members.some((member) => itemKey(member.item) === key);
  return pages.findIndex((entries) => entries.some(holds)) + 1;
}
