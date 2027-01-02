// Showing one bot's update across repositories as one group (#6208). This only
// decides how the list lays rows out, as stacks.ts does for stacked pull
// requests.

import type { MergeOffer } from './data/offers';
import type { Entry } from './data/stacks';
import { effectiveCi, type SnapshotCi } from './effective-ci';
import { effectiveCiOf, type Keyed } from './live-folds';
import type { CiPillModel } from './ui/ci-pill-model';

export type TitledItem = {
  forge: string;
  repo: string;
  number: number;
  title: string;
  author: string;
};

// A grouped update ("group with 3 updates") carries a different set in each
// repository under one title, and so can a title with no version in it.
const GROUPED = /\bgroup\b.*\bupdates?\b|\(group\b/i;
const VERSION = /\bv\d+\b|\b\d+(\.\d+)+\b|\bdigest to [0-9a-f]{7,}\b/i;

export function namesUpdate(title: string): boolean {
  return !GROUPED.test(title) && VERSION.test(title);
}

// The two forges and a bot's two spellings must not split or join a group.
function groupKey(item: TitledItem): string | null {
  if (!namesUpdate(item.title)) return null;
  const bot = item.author.replace(/\[bot\]$/, '');
  return JSON.stringify([item.forge, bot, item.title]);
}

// The titles that name an update in two or more repositories.
function sharedTitles<T extends TitledItem>(
  entries: Entry<T>[],
): Map<string, T[]> {
  const byKey = new Map<string, T[]>();
  for (const entry of entries) {
    if (entry.kind !== 'single') continue;
    const key = groupKey(entry.item);
    if (key === null) continue;
    const members = byKey.get(key);
    if (members) members.push(entry.item);
    else byKey.set(key, [entry.item]);
  }
  for (const [key, members] of byKey) {
    if (new Set(members.map((m) => m.repo)).size < 2) byKey.delete(key);
  }
  return byKey;
}

/** Gathers the single rows that share a bot's title into one entry, placed
 * where the first of them sits. Only rows already listed can join, so a row a
 * filter hides is never part of a group. */
export function groupSameTitle<T extends TitledItem>(
  entries: Entry<T>[],
): Entry<T>[] {
  const groups = sharedTitles(entries);
  const out: Entry<T>[] = [];
  const emitted = new Set<string>();
  for (const entry of entries) {
    const key = entry.kind === 'single' ? groupKey(entry.item) : null;
    const members = key === null ? undefined : groups.get(key);
    if (key === null || !members) {
      out.push(entry);
      continue;
    }
    if (emitted.has(key)) continue;
    emitted.add(key);
    out.push({
      kind: 'same-title',
      members: members.map((item) => ({ item, matched: true })),
    });
  }
  return out;
}

const CI_REASONS: Record<string, string> = {
  pending: 'checks running',
  failure: 'checks failed',
  cancelled: 'checks cancelled',
  none: 'no checks',
};

/** Why a group's Merge leaves this pull request out, or null when it can be
 * merged: green, with a Merge the server offers. `offer` is the row's own
 * Merge, null where there is none. */
export function mergeBlocker(
  item: SnapshotCi & Partial<Keyed> & { headSha?: string },
  offer: MergeOffer | null,
): string | null {
  const ci = ciReason(item);
  if (ci) return ci;
  // With no commit to pin to, a merge could take a push nobody has seen.
  if (!item.headSha) return 'no commit to merge at';
  if (offer?.kind === 'open' || offer?.kind === 'confirm') return null;
  if (offer?.kind === 'merging') return 'already merging';
  if (offer?.kind === 'locked') return offer.reason;
  if (offer?.kind === 'wait') return offer.words;
  return "can't be merged now";
}

function ciReason(item: SnapshotCi & Partial<Keyed>): string | undefined {
  const { status } = effectiveCi(item, null);
  // Queued or running is what the menu counts, live jobs included.
  if (status === 'pending' && effectiveCiOf(item as Keyed).queuedOnly) {
    return 'checks queued';
  }
  return CI_REASONS[status];
}

// A row's pill word, worst first, and how the count line says it.
const WORST_FIRST: [word: string, said: string][] = [
  ['Failed', 'failed'],
  ['Failing', 'failing'],
  ['Running', 'running'],
  ['Queued', 'queued'],
  ['Approval', 'waiting for approval'],
  ['Cancelled', 'cancelled'],
  ['unknown', 'unknown'],
  ['No checks', 'no checks'],
  ['Passed', ''],
  ['Skipped', 'skipped'],
];

function rank(pill: CiPillModel): number {
  const at = WORST_FIRST.findIndex(([word]) => word === pill.word);
  return at < 0 ? WORST_FIRST.length : at;
}

// The group draws a bare word: the counts are each row's own.
function bare(pill: CiPillModel): CiPillModel {
  return {
    ...pill,
    classes: pill.classes.replace(/ (filled|rechecking)\b/g, ''),
    fill: undefined,
    count: '',
    detail: '',
    rechecking: false,
    hidden: '',
    name: pill.word,
    tally: undefined,
  };
}

/** A group's count line, and the pill of the worst of its rows. It reads the
 * pills the rows are drawn with, so it can't name a state none of them shows. */
export function sameTitleSummary(
  members: {
    item: { repo: string };
    row: { ci: { model: CiPillModel } };
  }[],
): { text: string; pill: CiPillModel } {
  const worst = members
    .map((m) => m.row.ci.model)
    .reduce((a, b) => (rank(b) < rank(a) ? b : a));
  const repos = new Set(members.map((m) => m.item.repo)).size;
  const said = WORST_FIRST[rank(worst)]?.[1] ?? worst.word.toLowerCase();
  const checks = said ? `worst check state: ${said}` : 'all checks passed';
  return {
    text: `${repos} repositories · ${members.length} open · ${checks}`,
    pill: bare(worst),
  };
}
