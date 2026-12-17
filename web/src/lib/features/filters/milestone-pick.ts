// The Milestone filter on the Issues page: which issues a saved pick lets
// through, and the choices it offers. A milestone belongs to one repository, so
// one name in several repositories is one choice that matches them all.

import type { FilterableItem } from '../../data/filterable-item.js';
import {
  type PickChoice,
  type PickFilterConfig,
  parsePick,
} from '../../label-filter.js';
import { labelKey } from '../../label-name.js';

// The pick for an issue that is in no milestone. Every milestone is saved as
// `t:` and its title, so a milestone titled "none" cannot be mistaken for it.
export const NO_MILESTONE = 'none';

function milestoneValue(title: string): string {
  return `t:${labelKey(title)}`;
}

// Does the issue match any of the picked milestones? Nothing picked lets it
// through.
export function carriesMilestone(
  milestone: { title: string } | null | undefined,
  saved: string | undefined,
): boolean {
  const picked = parsePick(saved);
  if (picked.length === 0) return true;
  return picked.includes(
    milestone ? milestoneValue(milestone.title) : NO_MILESTONE,
  );
}

function noteMilestone(
  tally: Tally,
  item: FilterableItem,
  m: NonNullable<FilterableItem['milestone']>,
) {
  const repo = `${item.forge}:${item.repo}`;
  tally.repos.add(repo.toLowerCase());
  tally.seen.set(`${repo}#${m.number}`, {
    open: m.openCount ?? 0,
    closed: m.closedCount ?? 0,
  });
}

type Tally = {
  text: string;
  repos: Set<string>;
  // The repository's name, read when it is the only one.
  repoName: string;
  // Each milestone is counted once, however many of its issues are on screen.
  seen: Map<string, { open: number; closed: number }>;
};

// How much of a milestone is closed, summed over its repositories, and where
// it lives: the repository, or "N repos" when the name is in several.
function progressOf(tally: Tally): NonNullable<PickChoice['milestone']> {
  let open = 0;
  let closed = 0;
  for (const counts of tally.seen.values()) {
    open += counts.open;
    closed += counts.closed;
  }
  const repos =
    tally.repos.size === 1 ? tally.repoName : `${tally.repos.size} repos`;
  return { openCount: open, closedCount: closed, repos };
}

// What the Milestone filter offers over the issues on screen: "No milestone"
// with its count, then each open milestone with how much of it is closed and
// where it lives. Nothing is offered while no issue is in a milestone.
export function milestoneChoices(items: FilterableItem[]): PickChoice[] {
  let none = 0;
  const byTitle = new Map<string, Tally>();
  for (const item of items) {
    const m = item.milestone;
    if (!m) {
      none++;
      continue;
    }
    if (m.state === 'closed') continue;
    const value = milestoneValue(m.title);
    let tally = byTitle.get(value);
    if (!tally) {
      tally = {
        text: m.title,
        repos: new Set(),
        repoName: item.repo,
        seen: new Map(),
      };
      byTitle.set(value, tally);
    }
    noteMilestone(tally, item, m);
  }
  if (byTitle.size === 0) return [];
  const out: PickChoice[] = [];
  if (none > 0)
    out.push({ value: NO_MILESTONE, text: 'No milestone', detail: `${none}` });
  const sorted = [...byTitle].sort(([a], [b]) => a.localeCompare(b));
  for (const [value, tally] of sorted) {
    out.push({ value, text: tally.text, milestone: progressOf(tally) });
  }
  return out;
}

// A saved pick as a reader knows it: the title as it was saved (lowercase), or
// "No milestone".
export function milestoneName(value: string): string {
  return value === NO_MILESTONE ? 'No milestone' : value.replace(/^t:/, '');
}

// The saved picks as one phrase.
export function milestoneText(saved: string | undefined): string {
  return parsePick(saved).map(milestoneName).join(', ');
}

export const MILESTONE_CONFIG: PickFilterConfig = {
  legend: 'Milestone',
  hint: 'Shows issues in any of the ticked milestones.',
  words: { all: 'All milestones', many: 'milestones' },
  clearText: 'Clear milestones',
  emptyText: 'No milestones on this page.',
  ariaName: 'Filter by milestone',
  // A saved title is lowercase; "No milestone" reads the same on any page.
  unoffered: milestoneName,
};
