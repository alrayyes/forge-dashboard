import type { Schema } from './data/api';
import { textMarks } from './search-marks';

// What the Milestones page does with the list the server sends (#8259). The
// server states facts: due dates, counts, state. Which are overdue or done is
// decided here, against the reader's own "today".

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

/** The same page size as the other overviews. */
export const PAGE_SIZE = 25;

/** Days ahead the "Next 14 days" filter reaches, today included. */
const SOON_DAYS = 14;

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

function plusDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const isOpen = (m: ListedMilestone) => m.state === 'open';

function dueMatches(m: ListedMilestone, due: DueFilter, today: string) {
  switch (due) {
    case 'any':
      return true;
    case 'none':
      return !m.dueOn;
    case 'overdue':
      return isOpen(m) && !!m.dueOn && m.dueOn < today;
    case 'soon':
      return (
        isOpen(m) &&
        !!m.dueOn &&
        m.dueOn >= today &&
        m.dueOn <= plusDays(today, SOON_DAYS)
      );
  }
}

// What the search matches is what the page marks (#8469).
export const searchRanges = (text: string, search: string) =>
  textMarks(text, search.trim());

function searchMatches(m: ListedMilestone, search: string) {
  if (!search.trim()) return true;
  return [m.title, m.repo, m.description].some(
    (s) => searchRanges(s, search).length > 0,
  );
}

export function filterMilestones(
  list: readonly ListedMilestone[],
  f: MilestoneFilters,
  today: string,
): ListedMilestone[] {
  return list.filter(
    (m) =>
      (f.state === 'all' || m.state === f.state) &&
      dueMatches(m, f.due, today) &&
      (!f.forge || m.forge === f.forge) &&
      searchMatches(m, f.search),
  );
}

export type Counts = {
  state: Record<StateFilter, number>;
  due: Record<DueFilter, number>;
  forge: Record<string, number>;
};

/** Each pill's count is what choosing it would show, the other groups kept. */
export function countsFor(
  list: readonly ListedMilestone[],
  f: MilestoneFilters,
  today: string,
): Counts {
  const n = (over: Partial<MilestoneFilters>) =>
    filterMilestones(list, { ...f, ...over }, today).length;
  const forges = [...new Set(list.map((m) => m.forge))].sort((a, b) =>
    a.localeCompare(b),
  );
  return {
    state: {
      open: n({ state: 'open' }),
      closed: n({ state: 'closed' }),
      all: n({ state: 'all' }),
    },
    due: {
      any: n({ due: 'any' }),
      overdue: n({ due: 'overdue' }),
      soon: n({ due: 'soon' }),
      none: n({ due: 'none' }),
    },
    forge: {
      '': n({ forge: '' }),
      ...Object.fromEntries(forges.map((id) => [id, n({ forge: id })])),
    },
  };
}

const total = (m: ListedMilestone) => m.openCount + m.closedCount;
const share = (m: ListedMilestone) =>
  total(m) === 0 ? 0 : m.closedCount / total(m);
const byRepo = (a: ListedMilestone, b: ListedMilestone) =>
  a.repo.localeCompare(b.repo) || a.number - b.number;

export function sortMilestones(
  list: readonly ListedMilestone[],
  by: MilestoneSort,
): ListedMilestone[] {
  const out = [...list];
  switch (by) {
    case 'due':
      return out.sort((a, b) => {
        if (!a.dueOn !== !b.dueOn) return a.dueOn ? -1 : 1;
        if (a.dueOn && b.dueOn && a.dueOn !== b.dueOn)
          return a.dueOn < b.dueOn ? -1 : 1;
        return byRepo(a, b);
      });
    case 'progress':
      return out.sort((a, b) => share(b) - share(a) || byRepo(a, b));
    case 'updated':
      return out.sort(
        (a, b) =>
          (a.updatedAt < b.updatedAt
            ? 1
            : a.updatedAt > b.updatedAt
              ? -1
              : 0) || byRepo(a, b),
      );
    case 'repo':
      return out.sort(byRepo);
  }
}

export function pageOf<T>(
  list: readonly T[],
  page: number,
): { rows: T[]; page: number; pages: number } {
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  const at = Math.min(Math.max(1, page), pages);
  return {
    rows: list.slice((at - 1) * PAGE_SIZE, at * PAGE_SIZE),
    page: at,
    pages,
  };
}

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
  if (dueMatches(m, 'overdue', today)) return 'overdue';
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
