// Whether a row's action entry is a two-step interaction a moved row could
// break, so a snapshot must not reorder the board under it.

export type RowActionEntry = {
  phase: string;
  queued?: { posted?: boolean };
};

// Phases that are not a click of this page's own mid-way: nothing to protect.
// "locked" already swaps the button for a single-click Retry, "rebasing" is a
// bot acting on its own, and "cancelled" is a cancel the forge took that only
// a stale snapshot still lists.
const NOT_IN_FLIGHT = new Set([
  'idle',
  'locked',
  'merged',
  'closed',
  'rebasing',
  'cancelled',
]);

// A request the server already has (`posted`) holds nothing: the wait can last
// minutes and leaves nothing to click (#6430). The pointer on the list still
// keeps rows from moving.
export function holdsTheBoard(entry: RowActionEntry): boolean {
  return !entry.queued?.posted && !NOT_IN_FLIGHT.has(entry.phase);
}

// Whether any row in any of the action state maps holds the board. The board
// asks this before it applies a snapshot.
export function anyRowHoldsTheBoard(
  stateMaps: Record<string, RowActionEntry>[],
): boolean {
  return stateMaps.some((stateMap) =>
    Object.values(stateMap).some(holdsTheBoard),
  );
}
