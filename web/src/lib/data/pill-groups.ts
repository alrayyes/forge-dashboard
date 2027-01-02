// The quick filter pills and the pill groups they sit in, with their labels and
// the reading and setting of a group's pick (#5182).
import {
  FORGE_LABELS,
  forgeIds,
  isKnownForge,
  ownOf,
} from '#lib/data/forges.js';
import type { SharedFilterState } from './shared-filter-state.js';

// The pull-request-only quick filter pills (#678). Each belongs to one of the
// PILL_GROUPS below and is stored under that group's key (#3734).
export const QUICK_FILTERS = [
  'failing',
  'running',
  'queued',
  'passing',
  'cancelled',
  'no-checks',
  'ready',
  'needs-review',
  'review-requested',
  'conflicting',
  'out-of-date',
  'behind-base',
] as const;
export type QuickFilter = (typeof QUICK_FILTERS)[number];

// The pill groups (#3734): independent single-choice groups, each with an
// "All", combined with AND. Forge lives in shared.forge, the others under
// their own pr key. Review is apart from Merge because Ready and the review
// states overlap with merge state, so one group would bring back the choice of
// only one.
export const PILL_GROUPS = {
  // The forges the server reports (forges.ts), read when asked: a forge added
  // server-side is a pill without a change here (#3978).
  get forge(): readonly string[] {
    return forgeIds();
  },
  ci: ['failing', 'running', 'queued', 'passing', 'cancelled', 'no-checks'],
  merge: ['conflicting', 'out-of-date', 'behind-base'],
  review: ['ready', 'needs-review', 'review-requested'],
} as const;
export type PillGroup = keyof typeof PILL_GROUPS;
export const PILL_GROUP_NAMES = Object.keys(PILL_GROUPS) as PillGroup[];
export const PILL_GROUP_LABELS: Record<PillGroup, string> = {
  forge: 'Forge',
  ci: 'CI',
  merge: 'Merge',
  review: 'Review',
};
// The text on a fixed pill. A forge pill's text is the forge's own label.
export const PILL_LABELS: Record<string, string> = {
  failing: 'Failing',
  running: 'Running',
  queued: 'Queued',
  passing: 'Passing',
  cancelled: 'Cancelled',
  'no-checks': 'No checks',
  conflicting: 'Conflicting',
  'out-of-date': 'Out of date',
  'behind-base': 'Behind the base branch',
  ready: 'Ready',
  'needs-review': 'Needs review',
  'review-requested': 'Review requested',
};

// The text on a pill, and after the group name in its active-filter chip: a
// forge's label from forges.ts, else the fixed pill's, else the name itself.
export function pillLabel(pill: string): string {
  return ownOf(FORGE_LABELS, pill) ?? ownOf(PILL_LABELS, pill) ?? pill;
}

// The group a pill is in; 'all' and unknown names have none, read as forge
// for a lookup that must return something.
export function pillGroupOf(pill: string): PillGroup {
  for (const group of PILL_GROUP_NAMES)
    if ((PILL_GROUPS[group] as readonly string[]).includes(pill)) return group;
  return 'forge';
}

// The pick of one group, or '' for none. Forge is shared with the other pages;
// the rest are this board's own.
function pillStore(state: SharedFilterState, group: PillGroup) {
  return group === 'forge' ? state.shared : state.pr;
}

// The pill that's active in a group, else "all". A value saved for a pill that
// is gone (Bot PRs, #1192) or that belongs to another group matches nothing,
// so it doesn't count as active either.
export function activePill(state: SharedFilterState, group: PillGroup): string {
  const value = pillStore(state, group)[group];
  if (value && (PILL_GROUPS[group] as readonly string[]).includes(value))
    return value;
  return 'all';
}

// The forge pick in effect: a saved pick no forge pill offers reads as All,
// the way activePill reads it, so every reader of the pick agrees (#4167,
// #4171). Before the first read nothing is listed, so a well-formed pick
// stands (isKnownForge), and the server lists only the forges set up: a pick
// for another reads as All and stays saved until that forge is listed.
export function effectiveForge(pick: string | undefined): string {
  return pick && isKnownForge(pick) ? pick : '';
}

// The pill in effect on a page. The issues page ignores the pull-request-only
// groups (#827), so only the forge group is in effect there.
export function effectivePill(
  state: SharedFilterState,
  group: PillGroup,
  isIssues: boolean,
): string {
  if (isIssues && group !== 'forge') return 'all';
  return activePill(state, group);
}

// Activates one pill in its group, or 'all' to clear the group; the other
// groups are left as they are. Mutated, not replaced: board closures hold
// these exact objects. Set to '' rather than deleted, so a merge of the
// server's copy over a stale cookie still clears the old pick.
export function setPill(
  state: SharedFilterState,
  group: PillGroup,
  pill: string,
): void {
  pillStore(state, group)[group] = (
    PILL_GROUPS[group] as readonly string[]
  ).includes(pill)
    ? pill
    : '';
}
