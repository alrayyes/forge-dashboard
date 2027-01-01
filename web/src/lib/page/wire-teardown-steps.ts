// The order the page stops what it started, in one place: the steps given to
// createPageTeardown's `teardown`. Dashboard.svelte passes in what it made;
// the order here is the page's own and is pinned by a test. Moved out of
// startDashboard (#6994).

import type { PageTeardown } from '#lib/page/page-teardown.js';

type Destroyable = { destroy: () => void };

export type TeardownParts = {
  following: Destroyable;
  /** What wirePageClock returned. */
  clock: {
    stopServiceStatus: () => void;
    stopTimezone: () => void;
    stopTick: () => void;
  };
  leavePage: () => void;
  titleHover: Destroyable;
  rowCells: Destroyable;
  footerButtons: Destroyable;
  headerParts: Destroyable;
  picks: Destroyable;
  stopSlashShortcut: () => void;
  holdsPointer: { stop: () => void };
  reads: { stop: () => void };
  waits: Destroyable;
  stopBanners: () => void;
  rowFolds: Destroyable;
  hiddenPulls: Destroyable;
};

/** The page's cleanup, from createPageTeardown's `teardown` and what the page made. */
export function stopPageInOrder(
  teardown: PageTeardown['teardown'],
  p: TeardownParts,
) {
  return teardown({
    beforeAbort: [() => p.following.destroy(), p.clock.stopServiceStatus],
    afterAbort: [
      p.leavePage,
      () => p.titleHover.destroy(),
      () => p.rowCells.destroy(),
      () => p.footerButtons.destroy(),
      () => p.headerParts.destroy(),
      () => p.picks.destroy(),
      p.clock.stopTimezone,
      p.stopSlashShortcut,
      () => p.holdsPointer.stop(),
      () => p.reads.stop(),
      () => p.waits.destroy(),
      p.clock.stopTick,
      p.stopBanners,
      () => p.rowFolds.destroy(),
      () => p.hiddenPulls.destroy(),
    ],
  });
}
