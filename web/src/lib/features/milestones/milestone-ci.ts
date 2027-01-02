import { checkSegments } from '../../check-counts.js';
import { effectiveCi } from '../../effective-ci.js';
import type { LinkedPullRequest, PillCi } from '../../linked-pull-requests.js';
import { ciPillModel } from '../../ui/ci-pill-model.js';
import { CI_LABELS, CI_SLOT_GLYPHS, SEGMENTED_CI } from '../../ui/ci-words.js';

/**
 * The pipeline on the pill of a pull request that will close an issue, in the
 * milestone dialog: the same word, glyphs and counts as the pull request's own
 * row. The dialog holds no live read of the jobs, so the snapshot's pill is all
 * it draws. Null for a pull request with nothing to say, which keeps the plain
 * pill.
 */
export function milestoneCiPill(pr: LinkedPullRequest): PillCi | null {
  const read = effectiveCi(
    {
      ...pr,
      runAwaitingApproval: pr.awaitingWorkflowApproval
        ? 'waiting'
        : 'not_waiting',
    },
    null,
  );
  const { status, awaiting } = read;
  const counting = pr.checksIncomplete === true && status !== 'none';
  const counted = checkSegments(read.counts).length > 0;
  if (!counted && !awaiting && !counting) return null;
  const model = ciPillModel({
    cls: status,
    glyph: awaiting ? 'awaiting_approval' : (CI_SLOT_GLYPHS[status] ?? ''),
    word: awaiting
      ? 'Waiting for workflow approval'
      : CI_LABELS[status] || status,
    awaiting,
    incomplete: pr.checksIncomplete === true,
    rechecking: false,
    counts:
      SEGMENTED_CI.has(status) || status === 'cancelled' || status === 'unknown'
        ? read.counts
        : undefined,
    reportsQueued: read.reportsQueued,
  });
  return {
    badge: { model, earlier: '' },
    label: model.word,
    said: model.name,
    count: model.count,
  };
}
