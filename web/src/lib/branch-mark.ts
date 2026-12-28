import {
  failedDeployments,
  type MainBranch,
  shownScheduledFailures,
} from './main-branches.js';
import { joined } from './row-marks.js';

/** The words on the "Needs you" chip of a branch row (#8876). Null when nothing
 * on the branch failed, or every line of it is hidden. */
export function branchMarkLabel(branch: MainBranch): string | null {
  const deployed = failedDeployments(branch).length > 0;
  const runs = shownScheduledFailures(branch).length;
  const words: string[] = [];
  if (deployed) words.push('Deployment failed');
  if (runs === 1) words.push('Scheduled run failed');
  if (runs > 1) words.push(`${runs} scheduled runs failed`);
  return joined(words);
}
