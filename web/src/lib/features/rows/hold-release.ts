// What lifts the hold on a snapshot that is waiting: focus leaving a row, the
// pipeline dialog closing and, on the issues page, a scroll. Dashboard.svelte
// passes in the reconcile calls, so this holds the triggers and none of the
// page's state.

export type HoldReleasePage = {
  // Only the issues page watches a scroll.
  view: string;
  reconcilePulls: () => unknown;
  reconcileIssues: () => unknown;
  issuesWaiting: () => boolean;
  // Aborted when the page is left; ends the scroll listener.
  signal: AbortSignal;
};

export function wireHoldRelease(page: HoldReleasePage) {
  // Focus leaving a row (or a dialog closing) lifts the hold. Deferred a
  // tick so document.activeElement has settled on the new target.
  document.getElementById('pr-rows')?.addEventListener('focusout', () => {
    setTimeout(page.reconcilePulls, 0);
  });
  document.getElementById('issue-rows')?.addEventListener('focusout', () => {
    setTimeout(page.reconcileIssues, 0);
  });
  // Scrolling back to the top lifts the hold, so what was waiting lands
  // where the reader can see it arrive.
  if (page.view === 'issues') {
    let scrollFrame = 0;
    window.addEventListener(
      'scroll',
      () => {
        if (scrollFrame) return;
        scrollFrame = requestAnimationFrame(() => {
          scrollFrame = 0;
          if (page.issuesWaiting()) page.reconcileIssues();
        });
      },
      { passive: true, signal: page.signal },
    );
  }
  document.getElementById('pipeline-dialog')?.addEventListener('close', () => {
    setTimeout(page.reconcilePulls, 0);
  });
}
