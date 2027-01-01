// The saved copy of the filters, asked for once as the page loads (#353). The
// cookie is a fast local cache for the first paint, not the source of truth
// across devices: this is what makes a second browser see filters set on the
// first. It runs in parallel with everything else and reconciles into the
// shared state whichever of "the first snapshot" or "the copy arrived" comes
// second, through `restored`. A real server value wins, but the page never
// waits on it. Dashboard.svelte passes in the boards' effects, so this holds
// the order and none of the page's state.

import type { SharedFilterState } from '#lib/data/shared-filter-state.js';
import {
  applyServerState,
  currentPage,
  hasTouched,
  loadStateFromServer,
  saveState,
} from './persistence.js';

export type ServerCopyPage = {
  sharedState: SharedFilterState;
  // The page is gone: its state and touched keys are not ours any more.
  destroyed: () => boolean;
  // The first snapshot has restored the controls from the state.
  restored: () => boolean;
  // Tells the reader about held picks the copy dropped.
  sayDroppedPicks: () => void;
  draftsPreferenceArrived: () => void;
  // Applies the held list, so the choices and the stale-pick check use it
  // (#1427).
  applyPending: () => void;
  updateOptions: () => void;
  syncControls: () => void;
  renderBoth: () => void;
};

export function loadServerCopy(page: ServerCopyPage): void {
  const { sharedState } = page;
  const started = currentPage();
  loadStateFromServer().then((got) => {
    // Another page has loaded, or this one is gone.
    if (page.destroyed() || started !== currentPage()) return;
    const before = JSON.stringify(sharedState);
    if (got) applyServerState(sharedState, got);
    page.sayDroppedPicks();
    // An edit made while the copy loaded was saved on top of the cookie's
    // values; save the merged state so the server keeps the copy's other
    // fields too (#1713).
    if (got && hasTouched()) saveState(sharedState);
    page.draftsPreferenceArrived();
    // Only when the server's copy actually differs from what the cookie
    // already gave the page: a re-render for nothing replaces every row
    // under the reader (#827).
    if (page.restored() && JSON.stringify(sharedState) !== before) {
      page.applyPending();
      page.updateOptions();
      page.syncControls();
      page.renderBoth();
    }
  });
}
