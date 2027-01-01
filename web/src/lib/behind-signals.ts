import { prKey } from './data/pull-key.js';
import type { PullRequestItem } from './data/wire.js';
import { rowState } from './row-state.js';

// What a row says about being behind the base branch, and when it stays
// quiet because something else already says it. Pure, so the rules are
// pinned without drawing a row.

export type BehindChipFacts = { text: string; id: string };

// The hidden "Behind <base>" words of a row or pop-up, or undefined when it
// says it another way. No pill draws them (#8472). The words are the server's own next step where it
// has one (a release pull request says why auto-update skips it), else the
// general one.
export function behindChipFacts(
  item: PullRequestItem,
  quiet: BehindChipInput,
  id: string,
): BehindChipFacts | undefined {
  const { chip, chipLabel } = rowState(item);
  // One the dashboard asked for itself (#9370) counts as requested.
  const rebaseRequested = quiet.rebaseRequested || !!item.autoRebaseRequestedAt;
  if (
    chip !== 'behind' ||
    chipLabel === null ||
    !showsBehindChip({ ...quiet, rebaseRequested })
  )
    return undefined;
  const next =
    item.status?.code === 'behind' && item.status.next
      ? item.status.next
      : 'Bring it up to date to unlock Merge';
  return {
    text: `${chipLabel}. ${next.replace(/\.?$/, '.')}`,
    id,
  };
}

export type BehindChipInput = {
  // Merged or closed: its row keeps that badge alone.
  settled: boolean;
  // A bot rebase or Update branch was asked for and hasn't timed out.
  rebaseRequested: boolean;
  // An action waits for the rate-limit reset. Every one that can be queued
  // brings the branch up to date.
  queued: boolean;
};

// Whether a row says "Behind <base>". It stays quiet while the
// row already says the fix is under way, by the wait chip of a requested
// rebase or a queued action, and on a merged or closed row (#4578).
export function showsBehindChip(input: BehindChipInput): boolean {
  return !(input.settled || input.rebaseRequested || input.queued);
}

// The "Behind the base branch" status block. Where the hidden words say it (a
// row, the pop-up's header) none is drawn; Update branch is the fix (#4578,
// #4655). The pop-up keeps the block while those words stay quiet.
export function showsBehindStatus(
  code: string | undefined,
  chipDrawn: boolean,
): boolean {
  return !(chipDrawn && code === 'behind');
}

// A fix the row already asked for, so its own chip says it: a bot rebase or an
// Update branch.
export function fixRequestedIn(
  rebaseRequested: (item: PullRequestItem) => boolean,
  updateRequested: (item: PullRequestItem) => boolean,
): (item: PullRequestItem) => boolean {
  return (item) => rebaseRequested(item) || updateRequested(item);
}

// Whether a row's Update branch has been asked for and not yet been seen.
export function updateRequestedIn(
  state: Record<string, { phase: string }>,
): (item: PullRequestItem) => boolean {
  return (item) => state[prKey(item)]?.phase === 'queued';
}

// The locked Merge a behind row draws. Once Update branch is queued the wait
// clears by itself, so the row's chip is the one line and the locked button
// goes (#4532). The pop-up keeps it, and so does every block the person can
// act on.
export function dropsBehindMerge(
  code: string | undefined,
  updateRequested: boolean,
  onRow: boolean,
): boolean {
  return onRow && code === 'behind' && updateRequested;
}
