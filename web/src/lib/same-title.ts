// Showing one bot's update across repositories as one group (#6208). This only
// decides how the list lays rows out, as stacks.ts does for stacked pull
// requests.

import { effectiveCi, type SnapshotCi } from './effective-ci';
import type { MergeOffer } from './offers';
import type { Entry } from './stacks';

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
  item: SnapshotCi & { headSha?: string },
  offer: MergeOffer | null,
): string | null {
  const ci = CI_REASONS[effectiveCi(item, null).status];
  if (ci) return ci;
  // With no commit to pin to, a merge could take a push nobody has seen.
  if (!item.headSha) return 'no commit to merge at';
  if (offer?.kind === 'open' || offer?.kind === 'confirm') return null;
  if (offer?.kind === 'merging') return 'already merging';
  if (offer?.kind === 'locked') return offer.reason;
  if (offer?.kind === 'wait') return offer.words;
  return "can't be merged now";
}

// Worst first.
const STATES = ['failure', 'pending', 'cancelled', 'none', 'success'];
const STATE_WORDS: Record<string, string> = {
  failure: 'failed',
  pending: 'running',
  cancelled: 'cancelled',
  none: 'no checks',
};

/** A group's count line, and the worst check state among its members. */
export function sameTitleSummary(
  members: { item: SnapshotCi & { repo: string } }[],
): { text: string; state: string } {
  const found = members.map((m) => effectiveCi(m.item, null).status);
  const state = STATES.find((s) => found.includes(s)) ?? 'none';
  const repos = new Set(members.map((m) => m.item.repo)).size;
  const checks =
    state === 'success'
      ? 'all checks passed'
      : `worst check state: ${STATE_WORDS[state]}`;
  return {
    text: `${repos} repositories · ${members.length} open · ${checks}`,
    state,
  };
}
