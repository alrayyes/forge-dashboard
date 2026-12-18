// What holds a list update back, and what the page does once a list lands
// (#6989). data/row-holds.ts keeps the waiting rows; this says when they wait.

import { anyRowHoldsTheBoard } from './row-action-in-flight.js';
import { offerAction } from './shown-list.js';
import { createPointerHold } from './ui/pointer-hold.js';

export type BoardHolds<Item> = {
  view: () => string;
  // The action state maps whose row may be mid-interaction (#212).
  rowStates: () => Parameters<typeof anyRowHoldsTheBoard>[0];
  detailsOpen: () => boolean;
  paused: () => boolean;
  // Draws what was waiting, if nothing else holds it.
  reconcile: { pulls: () => boolean; issues: () => boolean };
  titleFilterSet: () => boolean;
  suggestTitles: () => void;
  // Rebuilds the filter choices and, if a pick was dropped, the lists.
  rebuildChoices: (typing: boolean) => void;
  // The details dialog, which follows its own pull request.
  dialog: {
    key: () => string | null;
    // The pull request a close from the dialog drew as Closed.
    closedKey: () => string | undefined;
    keyOf: (item: Item) => string;
    gone: (gone: boolean) => void;
    follow: (item: Item) => void;
  };
};

export function createBoardHolds<Item>(page: BoardHolds<Item>) {
  // A modal that isn't the details dialog.
  function otherModalOpen(): boolean {
    const open = document.querySelectorAll('dialog[open]').length;
    return open > (page.detailsOpen() ? 1 : 0);
  }

  // Whether a re-render now would be felt: a row action is in flight (or an
  // armed confirm waits for its second click), or a modal other than the
  // details dialog is open. The details dialog is deliberately not here: it
  // follows its own pull request, and nothing behind it can be clicked, so
  // the board behind it may move.
  function freezes(): boolean {
    return anyRowHoldsTheBoard(page.rowStates()) || otherModalOpen();
  }

  const pointer = createPointerHold({
    lists: ['pr-rows', 'issue-rows'].map((id) => document.getElementById(id)),
    toasts: document.getElementById('feedback-toasts'),
    settle: () => {
      if (page.view() === 'issues') page.reconcile.issues();
      else page.reconcile.pulls();
    },
  });

  const focusIn = (list: string) =>
    Boolean(document.activeElement?.closest(list));

  // Below the top (a little slack for a resting scroll position) or a control
  // in the list has focus: rows must not move under the reader.
  function issuesHeld(): boolean {
    const scrolled = window.scrollY > 8;
    return (
      scrolled ||
      focusIn('#issue-rows') ||
      pointer.restsOnList() ||
      otherModalOpen() ||
      page.paused()
    );
  }

  // The pointer rests on the list or a control in it has focus, as on the
  // issue list (#7897): rows must not move under keyboard focus either.
  function pullsHeld(): boolean {
    return pointer.restsOnList() || focusIn('#pr-rows');
  }

  // The Repo, Author and Label choices follow the list on screen, which can
  // trail the newest snapshot while it waits (#1427), so they are offered
  // again when a waiting list lands.
  function offer(change: 'none' | 'titles' | 'all' = 'all'): void {
    const typing = Boolean(
      document.activeElement?.matches('input[data-col="title"]'),
    );
    const action = offerAction(change, page.titleFilterSet(), typing);
    if (action === 'suggest') page.suggestTitles();
    // A pick the landed list no longer offers is cleared, so the list on
    // screen is filtered again without it.
    else if (action === 'rebuild') page.rebuildChoices(typing);
  }

  // Lets the open details dialog see the newest list, held or not, so it is
  // never left saying "gone" once its pull request is back.
  function followDialog(latest: Item[]): string | null {
    const key = page.dialog.key();
    if (key === null) return null;
    const fresh = latest.find((item) => page.dialog.keyOf(item) === key);
    page.dialog.gone(!fresh);
    // Not over the Closed state a close from the dialog drew.
    if (fresh && page.dialog.closedKey() !== key) page.dialog.follow(fresh);
    return key;
  }

  return { pointer, freezes, issuesHeld, pullsHeld, offer, followDialog };
}
