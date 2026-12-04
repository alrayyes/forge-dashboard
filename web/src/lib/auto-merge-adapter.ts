// Who holds an armed auto-merge. Per pull request the server says (the
// `autoMergeManager` field); per forge, where no pull request is at hand (a
// group's note), the forge's capabilities say, never its name. The Go side is
// dashboard.AppMergesArmed.

import { forgeCan } from './forges';

// This forge's merges are performed by this app once checks pass: for copy
// about a whole forge, not one pull request.
export function appHoldsAutoMerge(forge: string | undefined): boolean {
  return forgeCan(forge, 'autoMergeHeldByApp');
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
