// The words on the "Needs you" chip of a branch row (#8876). Apart from
// row-marks, which every page loads with the notification store.

import type { MainBranch } from '#lib/main-branches.js';
import { failedDeployments } from '#lib/main-branches-deployed.js';
import { failedScheduledRuns } from '#lib/main-branches-scheduled.js';
import { joined } from './row-marks.js';

/** Null when nothing on the branch failed, or every line of it is hidden. */
export function branchMarkLabel(branch: MainBranch): string | null {
  const deployed = failedDeployments([branch]).some((d) => !d.hidden);
  const runs = failedScheduledRuns([branch]).filter((r) => !r.hidden).length;
  const words: string[] = [];
  if (deployed) words.push('Deployment failed');
  if (runs === 1) words.push('Scheduled run failed');
  if (runs > 1) words.push(`${runs} scheduled runs failed`);
  return joined(words);
}
