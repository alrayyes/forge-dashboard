// What a stack's header says (#5879), worked out from its members and the
// server's facts about the stack. The server picks the worst state and sums
// the counts; this only decides what the header may show of them.

import type { CheckCounts } from '#lib/check-counts.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { effectiveCi, type SnapshotCi } from '#lib/effective-ci.js';
import { type CiPillModel, ciPillModel } from '#lib/ui/ci-pill-model.js';
import { CI_LABELS, CI_SLOT_GLYPHS } from './row-values.js';

export type StackHeaderModel = {
  /** Every pull request the stack has had, where the server knows. */
  size: number;
  /** The open members, less those drawn dimmed. */
  open: number;
  /** The open members drawn dimmed. */
  hidden: number;
  merged?: { merged: number; total: number };
  repo: string;
  base: string | undefined;
  ci: CiPillModel;
};

/** What the header and its steps read of a member's pull request. */
type StackItem = SnapshotCi &
  Pick<PullRequestItem, 'forge' | 'repo' | 'number' | 'baseBranch' | 'stack'>;

export type StackHeaderMember = { item: StackItem; matched: boolean };

function hasChecks(item: StackItem): boolean {
  const counts = effectiveCi(item, null).counts;
  if (!counts) return false;
  const { passed, running, waiting, failed } = counts;
  const rest =
    (counts.held ?? 0) +
    (counts.cancelled ?? 0) +
    (counts.notStarted ?? 0) +
    (counts.unknown ?? 0);
  return passed + running + waiting + failed + rest > 0;
}

// A header's pill. It counts only where every member's counts stand behind the
// sum: a member with no checks of its own would leave the total short.
function headerPill(members: StackHeaderMember[]): CiPillModel {
  const items = members.map((member) => member.item);
  const stack = items[0]?.stack;
  const state = stack?.state ?? 'none';
  const counts: CheckCounts | undefined = items.every(hasChecks)
    ? stack?.checks
    : undefined;
  const going = items
    .map((item) => effectiveCi(item, null))
    .filter((read) => read.status === 'pending');

  return ciPillModel({
    cls: state,
    glyph: CI_SLOT_GLYPHS[state] ?? '',
    word: CI_LABELS[state] ?? state,
    counts,
    reportsQueued:
      going.length > 0 && going.every((read) => read.reportsQueued),
  });
}

/**
 * Which step a member is. The server's position, not its place in the list: a
 * member the list wasn't sent leaves a gap, and siblings share a step.
 */
export function stepOf(
  member: StackHeaderMember,
  index: number,
  drawn: number,
): { n: number; of: number } {
  const { position, size } = member.item.stack ?? {};
  return { n: position ?? index + 1, of: size ?? drawn };
}

export function stackHeader(members: StackHeaderMember[]): StackHeaderModel {
  const bottom = members[0]?.item;
  const hidden = members.filter((member) => !member.matched).length;
  const { total, merged, size, position = 1 } = bottom?.stack ?? {};
  const open = size ?? members.length;

  return {
    size: total ?? open,
    open: open - hidden,
    hidden,
    merged: total && merged ? { merged, total } : undefined,
    repo: bottom?.repo ?? '',
    // Only the bottom's base is the stack's: a higher step's is its parent.
    base: position === 1 ? bottom?.baseBranch : undefined,
    ci: headerPill(members),
  };
}
