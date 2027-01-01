import {
  failedDeployments,
  type MainBranch,
  shownApprovals,
  shownInactiveSchedules,
  shownMissedSchedules,
  shownScheduledFailures,
} from '../../main-branches.js';
import { approvalWords, joined } from '../../row-marks.js';

// A branch row draws a mark per place a press on it leads: the failed
// deployment's own, one for the scheduled runs, and one for waiting approvals.
// Hidden lines count in none of them.

/** The words on the mark that opens the Deployments tab (#9068). Null when no
 * unhidden environment's last deployment failed. */
export const deploymentMarkLabel = (branch: MainBranch): string | null =>
  failedDeployments(branch).length > 0 ? 'Deployment failed' : null;

/** The one mark for a repository's scheduled runs (#9059): what is wrong with
 * them, red once one failed. Null when nothing is. */
export function scheduledMark(
  branch: MainBranch,
): { label: string; tone: 'red' | 'amber' } | null {
  const failed = shownScheduledFailures(branch).length;
  const kinds = [
    { count: failed, word: 'failed' },
    { count: shownMissedSchedules(branch).length, word: 'missed' },
    { count: shownInactiveSchedules(branch).length, word: 'turned off' },
  ].filter((kind) => kind.count > 0);
  if (kinds.length === 0) return null;
  const total = kinds.reduce((sum, kind) => sum + kind.count, 0);
  const what = kinds.length === 1 ? kinds[0].word : 'need you';
  return {
    tone: failed > 0 ? 'red' : 'amber',
    label:
      total === 1 ? `Scheduled run ${what}` : `${total} scheduled runs ${what}`,
  };
}

/** The words on the amber mark for what waits on approval (#8876). Null when
 * nothing does, or every such line is hidden. */
export function approvalMarkLabel(branch: MainBranch): string | null {
  const held = shownApprovals(branch).flatMap((a) => a.runs);
  return held.length ? joined(approvalWords({ runs: held })) : null;
}
