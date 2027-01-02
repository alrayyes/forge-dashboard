// A Renovate rebase the forge has just cancelled stays "cancelled" on this
// page until a snapshot stops listing the cancel, so a refresh that failed or
// repeated the old snapshot can't redraw an idle Cancel button from it. A box
// ticked again later is listed by a newer snapshot, which starts clean.

export type CancelEntry = { phase: string };

// Forgets each cancelled entry whose pull request no longer lists the cancel.
export function settleCancelled(
  states: Record<string, CancelEntry>,
  listsCancel: (prKey: string) => boolean,
): void {
  for (const key of Object.keys(states)) {
    if (states[key].phase === 'cancelled' && !listsCancel(key))
      delete states[key];
  }
}

// The same, from a snapshot's pull requests: a cancel is listed by the pull
// request whose `listsCancel` says so. Nothing is read unless an entry is
// cancelled.
export function settleCancelledIn<P>(
  states: Record<string, CancelEntry>,
  pulls: readonly P[],
  listsCancel: (pull: P) => boolean,
  keyOf: (pull: P) => string,
): void {
  if (!Object.values(states).some((e) => e.phase === 'cancelled')) return;
  const listing = new Set(pulls.filter(listsCancel).map(keyOf));
  settleCancelled(states, (key) => listing.has(key));
}
