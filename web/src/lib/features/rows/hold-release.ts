// What lifts the hold on a snapshot that is waiting: focus leaving a row and
// the pipeline dialog closing. Dashboard.svelte passes in the reconcile calls,
// so this holds the triggers and none of the page's state.

export type HoldReleasePage = {
  reconcilePulls: () => unknown;
  reconcileIssues: () => unknown;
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
  document.getElementById('pipeline-dialog')?.addEventListener('close', () => {
    setTimeout(page.reconcilePulls, 0);
  });
}
