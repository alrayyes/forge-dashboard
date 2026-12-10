// What the Activity cell says (the row's author and one dated line). The cell
// has no column caption, so the date carries its own word, and the tip holds
// both exact times.

/** Which of a row's dates the cell shows. */
export type Dated = 'updated' | 'created' | 'closed';

/** "Sorted by Created" dates a row by when it was opened; every other sort,
 * Last activity included, by its last activity. */
export function datedBy(sort: string | undefined): Dated {
  return sort === 'created' ? 'created' : 'updated';
}

/** The word before the age: "updated 6m ago", "opened 3d ago". */
export function activityWord(dated: Dated): string {
  if (dated === 'created') return 'opened';
  return dated === 'closed' ? 'closed' : 'updated';
}

/** Both exact times, one per line, for the tip. `said` words one time. */
export function activityTip(
  when: { createdAt: string; updatedAt: string },
  said: (iso: string) => string,
): string {
  return `Opened ${said(when.createdAt)}\nUpdated ${said(when.updatedAt)}`;
}

/** A forge's bot account name ends in "[bot]": the cell shows the name and a
 * small "bot" tag instead. */
export function authorParts(author: string): { name: string; bot: boolean } {
  const suffix = '[bot]';
  if (author.length > suffix.length && author.endsWith(suffix))
    return { name: author.slice(0, -suffix.length), bot: true };
  return { name: author, bot: false };
}
