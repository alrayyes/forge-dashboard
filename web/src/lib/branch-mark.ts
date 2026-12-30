import {
  failedDeployments,
  type MainBranch,
  shownApprovals,
  shownInactiveSchedules,
  shownMissedSchedules,
  shownScheduledFailures,
} from './main-branches.js';
import { approvalWords, joined } from './row-marks.js';

// A branch row draws two marks, since a press on one of them leads somewhere:
// the failed deployment's own, and one for everything else.

/** The words on the mark that opens the Deployments tab (#9068). Null when no
 * unhidden environment's last deployment failed. */
export const deploymentMarkLabel = (branch: MainBranch): string | null =>
  failedDeployments(branch).length > 0 ? 'Deployment failed' : null;

/** The tone of the other mark: a wait alone is amber, a failed run is red. */
export const branchMarkTone = (branch: MainBranch): 'red' | 'amber' =>
  shownScheduledFailures(branch).length > 0 ? 'red' : 'amber';

/** The words on the other "Needs you" chip of a branch row (#8876). Null when
 * no run failed, was missed or was turned off and nothing waits for approval,
 * or every line is hidden. */
export function restMarkLabel(branch: MainBranch): string | null {
  const runs = shownScheduledFailures(branch).length;
  const words: string[] = [];
  if (runs === 1) words.push('Scheduled run failed');
  if (runs > 1) words.push(`${runs} scheduled runs failed`);
  const missed = shownMissedSchedules(branch).length;
  if (missed === 1) words.push('Scheduled run missed');
  if (missed > 1) words.push(`${missed} scheduled runs missed`);
  const off = shownInactiveSchedules(branch).length;
  if (off === 1) words.push('Schedule turned off');
  if (off > 1) words.push(`${off} schedules turned off`);
  const held = shownApprovals(branch).flatMap((a) => a.runs);
  if (held.length) words.push(...approvalWords({ runs: held }));
  return joined(words);
}
