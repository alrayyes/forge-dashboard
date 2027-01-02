// The row action state maps a pull request row may be mid-way in, which hold
// the board until the row settles (#212). Dashboard.svelte makes each map next
// to its button; this names them once and hands board-holds.ts the list.
import type { RowActionEntry } from '#lib/data/row-action-in-flight.js';

type StateMap = Record<string, RowActionEntry>;

export type HoldingStates = {
  merge: StateMap;
  close: StateMap;
  updateBranch: StateMap;
  dependabot: StateMap;
  renovateRebase: StateMap;
  cancelRenovateRebase: StateMap;
  // The switch's request: a snapshot (the stream's, ahead of the answer)
  // must not redraw the row under it. The answer draws it once (#6508).
  autoMerge: StateMap;
  cancelAutoMerge: StateMap;
};

export function holdingStates(states: HoldingStates): StateMap[] {
  return [
    states.merge,
    states.close,
    states.updateBranch,
    states.dependabot,
    states.renovateRebase,
    states.cancelRenovateRebase,
    states.autoMerge,
    states.cancelAutoMerge,
  ];
}
