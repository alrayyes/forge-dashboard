import type { BoardHolds } from '#lib/board-holds.js';
import { type HoldingStates, holdingStates } from './hold-states.js';

type Inputs<Item> = {
  view: () => string;
  states: () => HoldingStates;
  details: () => { isOpen: () => boolean } | null | undefined;
  paused: () => boolean;
  reconcile: BoardHolds<Item>['reconcile'];
  titleFilter: () => string | undefined;
  suggestTitles: () => void;
  // Rebuilds the filter choices; true when a pick was dropped.
  updateChoices: (typing: boolean) => boolean;
  renderBoth: () => void;
  dialog: BoardHolds<Item>['dialog'];
};

// What the page tells the board holds, read when asked. Moved out of
// startDashboard (#6994).
export function boardHoldsPage<Item>(i: Inputs<Item>): BoardHolds<Item> {
  return {
    view: i.view,
    rowStates: () => holdingStates(i.states()),
    detailsOpen: () => !!i.details()?.isOpen(),
    paused: i.paused,
    reconcile: i.reconcile,
    titleFilterSet: () => Boolean(i.titleFilter()),
    suggestTitles: i.suggestTitles,
    rebuildChoices: (typing) => {
      if (i.updateChoices(typing)) i.renderBoth();
    },
    dialog: i.dialog,
  };
}
