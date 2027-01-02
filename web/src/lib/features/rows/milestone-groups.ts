// Issues grouped by milestone (#6248): which rows share a heading, what the
// heading says about them, and the order of the groups. A milestone belongs to
// one repository, so one name in several repositories is one group, as it is
// one choice in the Milestone filter.

import type { Retyped } from '#lib/data/api.js';
import { forgeLabelOf } from '#lib/data/forges.js';
import { dueFacts } from '#lib/milestone-issues.js';
import { labelKey } from '#lib/ui/label-name.js';
import type { ListEntry } from './list-layout.js';

export interface MilestoneRow {
  forge: string;
  repo: string;
  number: number;
  milestone?: Retyped<
    'Milestone',
    {
      number: number;
      title: string;
      state?: 'open' | 'closed';
      dueOn?: string | null;
      openCount?: number;
      closedCount?: number;
    }
  > | null;
}

export interface MilestoneFacts {
  /** What tells the group apart: the title in one case, or empty for none. */
  key: string;
  /** The repositories of the group's rows, in the order of their names. */
  repos: string[];
  /** The progress of its milestones, summed. `total` is 0 when unknown. */
  closed: number;
  total: number;
  /** The earliest due date of its milestones, in words. */
  due: { text: string; overdue: boolean } | null;
  datesDiffer: boolean;
  /** Every one of its milestones is closed. */
  closedState: boolean;
}

export interface MilestoneGroup<T> {
  name: string;
  forge: string;
  repo: string;
  count: number;
  entries: ListEntry<T>[];
  milestone: MilestoneFacts;
}

type Milestone = NonNullable<MilestoneRow['milestone']>;

function repoNames(rows: MilestoneRow[]): string[] {
  const repos = new Map(rows.map((r) => [`${r.forge}:${r.repo}`, r]));
  const all = [...repos.values()].sort((a, b) => a.repo.localeCompare(b.repo));
  return all.map((r) =>
    all.some((other) => other !== r && other.repo === r.repo)
      ? `${r.repo} (${forgeLabelOf(r.forge)})`
      : r.repo,
  );
}

function factsOf(
  key: string,
  rows: MilestoneRow[],
  now: number,
): { facts: MilestoneFacts; earliest: string | null } {
  // Each milestone once, however many of its issues are listed.
  const seen = new Map<string, Milestone>();
  for (const r of rows) {
    if (r.milestone)
      seen.set(`${r.forge}:${r.repo}#${r.milestone.number}`, r.milestone);
  }
  const milestones = [...seen.values()];
  // A due date is a day: the same day written with and without a time is one.
  const day = (d: string) => d.slice(0, 10);
  const dates = milestones.map((m) => m.dueOn ?? null);
  const earliest =
    dates
      .filter((d) => d !== null)
      .sort((a, b) => day(a).localeCompare(day(b)))[0] ?? null;
  const closedState =
    milestones.length > 0 && milestones.every((m) => m.state === 'closed');
  let closed = 0;
  let open = 0;
  for (const m of milestones) {
    closed += m.closedCount ?? 0;
    open += m.openCount ?? 0;
  }
  return {
    earliest,
    facts: {
      key,
      repos: repoNames(rows),
      closed,
      total: open + closed,
      due: dueFacts(earliest, closedState ? 'closed' : 'open', now),
      datesDiffer: new Set(dates.map((d) => d && day(d))).size > 1,
      closedState,
    },
  };
}

// Overdue, then dated, then undated, then the rows with no milestone.
function rank(facts: MilestoneFacts, earliest: string | null): number {
  if (!facts.key) return 3;
  if (facts.due?.overdue) return 0;
  return earliest ? 1 : 2;
}

/** The matched rows grouped by milestone title. */
export function listMilestoneGroups<T extends MilestoneRow>(
  matched: T[],
  now: number = Date.now(),
): MilestoneGroup<T>[] {
  const byKey = new Map<string, T[]>();
  for (const item of matched) {
    const key = item.milestone ? labelKey(item.milestone.title) : '';
    const rows = byKey.get(key);
    if (rows) rows.push(item);
    else byKey.set(key, [item]);
  }
  const groups = [...byKey].map(([key, rows]) => {
    const { facts, earliest } = factsOf(key, rows, now);
    // The same title in another case is one group, so the name is the first of
    // them in English order, not whichever row came first.
    const name =
      rows
        .flatMap((r) => (r.milestone ? [r.milestone.title] : []))
        .sort((a, b) => a.localeCompare(b, 'en'))[0] ?? 'No milestone';
    return {
      earliest: earliest ?? '',
      rank: rank(facts, earliest),
      group: {
        name,
        forge: rows[0].forge,
        repo: rows[0].repo,
        count: rows.length,
        entries: rows.map((item) => ({ kind: 'single' as const, item })),
        milestone: facts,
      },
    };
  });
  groups.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.earliest.slice(0, 10).localeCompare(b.earliest.slice(0, 10)) ||
      a.group.name.localeCompare(b.group.name, 'en'),
  );
  return groups.map((g) => g.group);
}
