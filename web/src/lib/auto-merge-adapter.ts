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

/** Why the switch is inert while the row's own merge runs. */
export const MERGE_UNDER_WAY = 'The merge is under way.';

/** The row's offer while the merge runs: the switch stays, but is inert. */
export function ifMerging<T extends object>(
  offer: T | null,
  state: { phase: string } | undefined,
): (T & { unavailable?: string }) | null {
  return offer && state?.phase === 'merging'
    ? { ...offer, unavailable: MERGE_UNDER_WAY }
    : offer;
}

/**
 * A dialog button for Enable or Cancel auto-merge while the merge runs:
 * aria-disabled and still focusable, with the reason, and a press goes nowhere.
 */
export function holdIfMerging(
  named: [string, HTMLElement | null][],
  state: { phase: string } | undefined,
) {
  if (state?.phase !== 'merging') return;
  for (const [name, cell] of named) {
    if (!cell || !name.endsWith('auto_merge')) continue;
    cell.setAttribute('aria-disabled', 'true');
    cell.title = [MERGE_UNDER_WAY, cell.title].filter(Boolean).join(' ');
    cell.addEventListener('click', (e) => e.stopImmediatePropagation(), {
      capture: true,
    });
  }
}
