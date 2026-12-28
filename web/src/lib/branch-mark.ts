// The words on the "Needs you" chip of a branch row (#8876). Apart from
// row-marks, which every page loads with the notification store.

import type { MainBranch } from '#lib/main-branches.js';
import { joined } from './row-marks.js';

/** Null when nothing on the branch failed, or every line of it is hidden. */
export function branchMarkLabel(branch: MainBranch): string | null {
  // A line is hidden only when it can be named to hide.
  const deployed = (branch.deployments ?? []).some(
    (d) => d.state === 'failed' && !(d.hideId && d.hidden),
  );
  const runs = (branch.scheduledFailures ?? []).filter((r) => !r.hidden).length;
  const words: string[] = [];
  if (deployed) words.push('Deployment failed');
  if (runs === 1) words.push('Scheduled run failed');
  if (runs > 1) words.push(`${runs} scheduled runs failed`);
  return joined(words);
}
