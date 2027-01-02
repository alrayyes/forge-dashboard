// The wait chips an auto-merge draws in a pull request row and its dialog: the
// armed state's chip, and the chip for what an unarmed row waits on. The page
// owns the facts (the row's state, the CI pill, which actions are open) and
// hands them in; what this decides is which chip, and with which words.

import { forgeLabelOf } from '#lib/data/forges.js';
import { isDropped, isQueued } from '#lib/data/row-state.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { queuedChip } from '#lib/merge-queue.js';
import {
  armedChipOnRow,
  armedRowChip,
  autoMergeChip,
  autoRebaseChip,
  buildWaitChip,
  type Chip,
  type MergeWait,
  mergeWaitChip,
  mergeWaitOnRow,
  reviewDecisionOf,
} from '#lib/wait-chip.js';

export type RowWaitChipsPage = {
  // The snapshot says the armed wait is on CI but the pill has moved on.
  autoMergeCiWaitIsStale: (pr: PullRequestItem) => boolean;
  isSettled: (pr: PullRequestItem) => boolean;
  // The row has a live Cancel auto-merge, which its pressed toggle shows.
  cancelOpen: (pr: PullRequestItem) => boolean;
  tipId: (pr: PullRequestItem) => string;
  // What an unarmed row waits on, null for none.
  rowWaitOf: (pr: PullRequestItem) => MergeWait | null;
  // Whether the row draws the Enable auto-merge button.
  enableOffered: (pr: PullRequestItem) => boolean;
  ago: (since: string) => string;
};

export function createRowWaitChips(page: RowWaitChipsPage) {
  const subject = (pr: PullRequestItem) => `${pr.repo}#${pr.number}`;

  // What an armed auto-merge has to say, in full. null when there is nothing
  // to say.
  function armedChipOf(pr: PullRequestItem): Chip | null {
    if (!pr.autoMerge) return null;
    // A wait on CI the pill has already seen finish is a short refresh (#4663).
    const stale =
      pr.autoMerge.state === 'waiting' && page.autoMergeCiWaitIsStale(pr);
    return stale
      ? mergeWaitChip('refresh', true, true, pr.pendingChecks)
      : autoMergeChip({
          state: pr.autoMerge.state,
          code: pr.autoMerge.code,
          message: pr.autoMerge.message,
          draft: pr.draft,
          forge: pr.forge,
          heldBy: pr.autoMergeHeldBy,
          manager: pr.autoMergeManager,
          autoUpdate: pr.autoUpdate,
          bot: pr.kind === 'dependency',
          holds: {
            review: reviewDecisionOf(pr.review?.decision),
            pendingChecks: pr.pendingChecks,
          },
        });
  }

  // The chip for an armed auto-merge: one short word, so the pills beside it
  // never shrink; the details dialog has the rest. The button that turns it
  // off is not in it (#4971). null when there is nothing to say, and for a
  // plain wait, which the pressed toggle says (#5886).
  function autoMergeWaitChip(pr: PullRequestItem): HTMLElement | null {
    const chip = armedChipOf(pr);
    if (!pr.autoMerge || !chip) return null;
    // The merge queue has the last word on a pull request it holds or dropped.
    if (isQueued(pr) || isDropped(pr)) return null;
    // A stopped auto-merge is the merge-state chip beside the CI pill, not a
    // wait chip (#6482): a refusal is that chip's, a failing check the CI pill's.
    if (chip.state === 'stopped') return null;
    // The pressed toggle says it, and its tooltip carries the words (#5886). A row
    // with no toggle to say it keeps the chip.
    if (!page.isSettled(pr) && page.cancelOpen(pr) && !armedChipOnRow(chip))
      return null;
    return buildWaitChip(armedRowChip(chip), {
      source: 'auto-merge',
      subject: subject(pr),
      tipId: page.tipId(pr),
    });
  }

  // The pass's own request leaves no bot request behind, so the row's chip
  // comes from when it was sent (#9370).
  function autoRebaseAskedChip(pr: PullRequestItem): HTMLElement | null {
    const since = pr.autoRebaseRequestedAt;
    if (!since || pr.botRequest || page.isSettled(pr)) return null;
    const ago = document.createElement('span');
    ago.className = 'feedback-requested';
    ago.textContent = page.ago(since);
    return buildWaitChip(autoRebaseChip(), {
      source: 'auto-merge',
      subject: subject(pr),
      tipId: page.tipId(pr),
      ago,
    });
  }

  function unarmedWaitChip(pr: PullRequestItem): HTMLElement | null {
    if (pr.mergeQueuePlace && isQueued(pr) && !page.isSettled(pr))
      return buildWaitChip(
        queuedChip(pr.mergeQueuePlace, forgeLabelOf(pr.forge)),
        {
          source: 'auto-merge',
          subject: subject(pr),
          tipId: page.tipId(pr),
        },
      );
    const asked = autoRebaseAskedChip(pr);
    if (asked) return asked;
    const wait = page.rowWaitOf(pr);
    // The CI pill says a wait on CI, so it has no chip (#5886).
    if (!wait || !mergeWaitOnRow(wait)) return null;
    // The tooltip only names Enable auto-merge where the row draws it.
    return buildWaitChip(
      mergeWaitChip(wait, false, page.enableOffered(pr), pr.pendingChecks),
      { source: 'auto-merge', subject: subject(pr), tipId: page.tipId(pr) },
    );
  }

  return { armedChipOf, autoMergeWaitChip, unarmedWaitChip };
}
