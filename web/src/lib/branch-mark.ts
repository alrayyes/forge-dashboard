import {
  failedDeployments,
  type MainBranch,
  shownApprovals,
  shownInactiveSchedules,
  shownMissedSchedules,
  shownScheduledFailures,
} from './main-branches.js';
import { approvalWords, joined } from './row-marks.js';

/** A wait alone is amber; a failure on the branch turns the chip red. */
export const branchMarkTone = (branch: MainBranch): 'red' | 'amber' =>
  failedDeployments(branch).length > 0 ||
  shownScheduledFailures(branch).length > 0
    ? 'red'
    : 'amber';

/** The words on the "Needs you" chip of a branch row (#8876). Null when nothing
 * on the branch failed, was missed, was turned off by the forge or waits for
 * approval, or every line of it is hidden. */
export function branchMarkLabel(branch: MainBranch): string | null {
  const deployed = failedDeployments(branch).length > 0;
  const runs = shownScheduledFailures(branch).length;
  const words: string[] = [];
  if (deployed) words.push('Deployment failed');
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
