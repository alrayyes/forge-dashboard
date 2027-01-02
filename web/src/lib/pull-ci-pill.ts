// The CI pill a pull request is drawn with, on its row and on a Needs you line.

import type { PullRequestItem } from '#lib/data/wire.js';
import { effectiveCi } from '#lib/effective-ci.js';
import type { PullRequestFold } from '#lib/pr-fold.js';
import { ciPillModel, isRechecking } from '#lib/ui/ci-pill-model.js';
import { CI_LABELS, CI_SLOT_GLYPHS, SEGMENTED_CI } from '#lib/ui/ci-words.js';

const NO_COUNTS = { passed: 0, running: 0, waiting: 0, failed: 0 };

const countsShown = (status: string) =>
  SEGMENTED_CI.has(status) || status === 'cancelled' || status === 'unknown';

/** What the pill reads: `live` is the jobs that stand in for the snapshot's,
 * and `restarting` says an update was asked for, so CI is about to start
 * over. */
export function pullCiRead(
  item: PullRequestItem,
  live: PullRequestFold | null,
  restarting = false,
) {
  const read = effectiveCi(item, live);
  const reset = read.status !== 'none' && restarting;

  return {
    read,
    reset,
    status: reset ? 'pending' : read.status,
    awaiting: read.awaiting && !reset,
  };
}

export function pullCiPill(
  item: PullRequestItem,
  live: PullRequestFold | null = null,
  restarting = false,
) {
  const { read, reset, status, awaiting } = pullCiRead(item, live, restarting);
  const counts = reset ? NO_COUNTS : read.counts;
  const model = ciPillModel({
    cls: status,
    glyph: awaiting ? 'awaiting_approval' : (CI_SLOT_GLYPHS[status] ?? ''),
    word: awaiting
      ? 'Waiting for workflow approval'
      : CI_LABELS[status] || status,
    awaiting,
    // The dialog's own list is read in full, so only the snapshot's pill
    // can be counting.
    incomplete: reset || (!live && item.checksIncomplete === true),
    // Kept on the dialog's own list too: that row is still being re-read.
    rechecking: isRechecking(item),
    counts: countsShown(status) ? counts : undefined,
    // Before a read of the jobs, only the server knows the pipeline is
    // queued and nothing has run.
    reportsQueued: read.reportsQueued,
  });

  return { status, awaiting, model };
}
