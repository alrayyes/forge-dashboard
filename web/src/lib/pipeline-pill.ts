import type { RunFacts } from './check-feed';
import { foldNewestRuns } from './check-fold';
import {
  CI_LABELS,
  CI_SLOT_GLYPHS,
  SEGMENTED_CI,
} from './features/rows/index.js';
import { CI_SLOT, SEGMENTED_STATUSES, STATUS_LABEL } from './main-branches';
import type { Check } from './pipeline-checks';
import { foldPullRequest } from './pr-fold';
import { type CiPillModel, ciPillModel } from './ui/ci-pill-model';

// The pill a row draws for the jobs the pipeline dialog lists, folded the way
// the row folds them while the dialog is open, so the header and the row say
// the same. Null where there is nothing to fold or the row draws no pill.
export function pipelinePill(
  kind: 'pull_request' | 'main_branch',
  checks: readonly Check[],
  runs: readonly RunFacts[] = [],
): CiPillModel | null {
  if (kind === 'pull_request') {
    const fold = foldPullRequest('not_waiting', checks, runs);
    if (!fold) return null;

    return ciPillModel({
      cls: fold.ci,
      glyph: CI_SLOT_GLYPHS[fold.ci] ?? '',
      word: CI_LABELS[fold.ci] ?? fold.ci,
      counts: fold.counts,
      segmented: SEGMENTED_CI.has(fold.ci),
      reportsQueued: fold.reportsQueued,
    });
  }
  const { status, counts, reportsQueued } = foldNewestRuns(checks, runs);
  const slot = CI_SLOT[status];
  if (!slot) return null;

  return ciPillModel({
    cls: slot.cls,
    glyph: slot.glyphs,
    word: STATUS_LABEL[status],
    awaiting: status === 'awaiting_approval',
    counts,
    segmented: SEGMENTED_STATUSES.has(status),
    reportsQueued,
  });
}
