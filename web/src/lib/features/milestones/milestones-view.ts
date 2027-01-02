import type { Schema } from '../../data/api';
import { textMarks } from '../../ui/search-marks';

// What the Milestones page does with the rows the server sends (#8259). The
// server picks, orders and counts them (#8708). What a row says about itself,
// such as overdue or done, is decided here, against the reader's own "today".

export type ListedMilestone = Schema<'ListedMilestone'>;

export type StateFilter = 'open' | 'closed' | 'all';
export type DueFilter = 'any' | 'overdue' | 'soon' | 'none';
export type MilestoneSort = 'due' | 'progress' | 'updated' | 'repo';

export type MilestoneFilters = {
  state: StateFilter;
  due: DueFilter;
  /** A forge's name, or '' for all of them. */
  forge: string;
  search: string;
};

export const milestoneKey = (m: ListedMilestone) =>
  `${m.forge}/${m.repo}/${m.number}`;

/** A row acted on, and the place it had. */
export type KeptRow = { row: ListedMilestone; at: number };

/**
 * A read's rows with the ones just closed or reopened still in their places,
 * whether or not the read's filters pick them now. A read that does have one
 * has the newer figures.
 */
export function withKept(
  rows: ListedMilestone[],
  kept: KeptRow[],
): ListedMilestone[] {
  const fresh = new Map(rows.map((r) => [milestoneKey(r), r]));
  const held = new Set(kept.map(({ row }) => milestoneKey(row)));
  const out = rows.filter((r) => !held.has(milestoneKey(r)));
  for (const { row, at } of [...kept].sort((a, b) => a.at - b.at))
    out.splice(at, 0, fresh.get(milestoneKey(row)) ?? row);
  return out;
}

/** The same page size as the other overviews. */
export const PAGE_SIZE = 25;

export const defaultFilters = (): MilestoneFilters => ({
  state: 'open',
  due: 'any',
  forge: '',
  search: '',
});

export function isDefault(f: MilestoneFilters): boolean {
  const d = defaultFilters();
  return (
    f.state === d.state &&
    f.due === d.due &&
    f.forge === d.forge &&
    f.search.trim() === d.search
  );
}

// What the search matches is what the page marks (#8469).
export const searchRanges = (text: string, search: string) =>
  textMarks(text, search.trim());

const total = (m: ListedMilestone) => m.openCount + m.closedCount;
const share = (m: ListedMilestone) =>
  total(m) === 0 ? 0 : m.closedCount / total(m);
/** A row's progress column: each number once, and the share for its bar. */
export function progressNote(m: ListedMilestone): {
  done: boolean;
  closed: string;
  /** Empty when there is nothing open to count. */
  open: string;
  percent: number;
} {
  if (total(m) === 0)
    return { done: false, closed: 'No issues yet', open: '', percent: 0 };
  if (m.openCount === 0)
    return {
      done: true,
      closed: `All ${m.closedCount} closed`,
      open: '',
      percent: 100,
    };
  return {
    done: false,
    closed: `${m.closedCount} of ${total(m)} closed`,
    open: `${m.openCount} open`,
    percent: share(m) * 100,
  };
}

export type Edge = 'overdue' | 'done' | 'open' | 'closed' | 'empty';

/** The row's left edge: amber when overdue, green when done, teal when open,
 * grey when closed or when it has no issues to say anything about. */
export function edgeOf(m: ListedMilestone, today: string): Edge {
  if (total(m) === 0) return 'empty';
  if (m.openCount === 0) return 'done';
  if (m.state === 'closed') return 'closed';
  if (m.dueOn && m.dueOn < today) return 'overdue';
  return 'open';
}

/** What the list says when the filters leave nothing. */
export function emptyText(f: MilestoneFilters): string {
  const noun = f.state === 'all' ? 'milestone' : `${f.state} milestone`;
  const q = f.search.trim();
  if (q) return `No ${noun} matches “${q}”.`;
  const parts: string[] = [];
  if (f.due === 'overdue') parts.push('is overdue');
  if (f.due === 'soon') parts.push('is due in the next 14 days');
  if (f.due === 'none') parts.push('has no due date');
  if (f.forge) parts.push(`is on ${f.forge}`);
  return `No ${noun}${parts.length ? ` ${parts.join(' and ')}` : ''}.`;
}
