// Who holds an armed auto-merge. Per pull request the server says (the
// `autoMergeManager` field); per forge, where no pull request is at hand (a
// group's note), the forge's `autoMergeManager` capability says, never its name. Unknown is not the app. The Go side is
// dashboard.AppMergesArmed.

import { scheduledOnCopy } from './forge-copy';
import { autoMergeManagerOf } from './forges';

// This forge's merges are performed by this app once checks pass: for copy
// about a whole forge, not one pull request.
export function appHoldsAutoMerge(forge: string | undefined): boolean {
  return autoMergeManagerOf(forge) === 'app';
}

// A merge the forge itself scheduled on a forge where the app otherwise does
// the merging: Cancel removes that one, not this app's own intent. The server
// says who manages auto-merge on the pull request; an omitted answer is
// unknown and is never read as the app managing it.
export function forgeHoldsArmed(item: {
  autoMergeManager?: 'dashboard' | 'forge';
  autoMergeHeldBy?: string;
}): boolean {
  return (
    item.autoMergeManager === 'dashboard' && item.autoMergeHeldBy === 'forge'
  );
}

// The pressed toggle's title: what the pull request waits for, then what
// pressing does where that differs from turning this app's intent off.
export function armedToggleTitle(
  item: Parameters<typeof forgeHoldsArmed>[0] & { forge: string },
  wait: string | undefined,
): string | undefined {
  const cancels = forgeHoldsArmed(item)
    ? scheduledOnCopy(item.forge).cancelTitle
    : undefined;
  return [wait, cancels].filter(Boolean).join(' ') || undefined;
}
