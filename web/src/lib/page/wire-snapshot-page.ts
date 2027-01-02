// What the page wires for one snapshot: the page's part of the store's snapshot
// handler (data/snapshot-page.ts) with each effect it asks for. It joins the
// banners, the locks, the queued actions, the auto-update and auto-merge choices,
// the rows, the dialogs and the filters, so the wiring sits here. Dashboard.svelte
// passes in what it has made; the properties of those are read once, when this is
// called, as the inline inputs were. The page's own state comes as functions read
// when a snapshot is applied. Moved out of startDashboard (#6994).

import { setFirstRefresh } from '#lib/data/first-refresh.svelte.js';
import { registerForgeCapabilities } from '#lib/data/forges.js';
import {
  createSnapshotPage,
  type SnapshotPageDeps as Deps,
} from '#lib/data/snapshot-page.js';
import { createAutoMergedAnnouncer } from '#lib/features/actions/index.js';
import * as Filters from '#lib/filters.js';
import { setNavCounts } from '#lib/nav-counts.svelte.js';

export type SnapshotWiring = {
  // The page's own state, read when a snapshot is applied.
  kind: Deps['kind'];
  paused: Deps['paused'];
  issuesView: Deps['issuesView'];
  refreshForgePills: Deps['refreshForgePills'];
  showHealth: Deps['showHealth'];
  // Made by the page already; a property read once is read when this is called.
  dashboard: Deps['store'];
  updating: Deps['updating'];
  reads: {
    feed: { followReadInterval: Deps['followReadInterval'] };
    // Read each time the drafts are offered.
    draftsButton: Parameters<typeof Filters.offerDrafts>[0];
    syncDraftsToggle: Deps['syncDraftsToggle'];
  };
  // Read each time a pull request is auto-merged.
  feedback: { notify: Deps['notify'] };
  locks: { clearStaleLocksOnSnapshot: Deps['clearStaleLocksOnSnapshot'] };
  queuedCancel: { settle: Deps['settleQueuedCancels'] };
  autoUpdate: { withChoices: Deps['withAutoUpdateChoices'] };
  autoMergeChoice: { withChoices: Deps['withAutoMergeChoices'] };
  hiddenPulls: Deps['hiddenPulls'];
  serverRequests: { sync: Deps['syncServerRequests'] };
  waits: { keepOnly: Deps['keepOnlyWaits'] };
  pullChecks: { follow: Deps['followPullChecks'] };
  reruns: { evict: Deps['evictReruns'] };
  sharedControls: { restoreFromSnapshot: Deps['restoreSharedControls'] };
  prRows: { ingest: Deps['ingestPulls'] };
  issueRows: { ingest: Deps['ingestIssues'] };
  issueBoard: { setItems: Deps['setIssueBoardItems'] };
  following: {
    openAddressed: Deps['openAddressed'];
    openAddressedIssue: Deps['openAddressedIssue'];
  };
  clearError: Deps['clearError'];
  rateLimitsRead: Deps['rateLimitsRead'];
  syncQueuedActions: Deps['syncQueuedActions'];
  cancelRenovateRebaseState: Deps['cancelRenovateRebaseState'];
  updateSharedFilterOptions: Deps['updateSharedFilterOptions'];
  renderPRBoard: Deps['renderPRBoard'];
  keepFocusAcross: Deps['keepFocusAcross'];
  followIssueDialog: Deps['followIssueDialog'];
  followReadOnlyPull: Deps['followReadOnlyPull'];
  renderBoth: Deps['renderBoth'];
};

export function wireSnapshotPage(page: SnapshotWiring) {
  const announceAutoMerged = createAutoMergedAnnouncer((message) =>
    page.feedback.notify({ title: 'Auto-merge', message, announce: message }),
  );
  return createSnapshotPage({
    kind: page.kind,
    paused: page.paused,
    updating: page.updating,
    clearError: page.clearError,
    followReadInterval: page.reads.feed.followReadInterval,
    registerForgeCapabilities,
    refreshForgePills: page.refreshForgePills,
    showHealth: page.showHealth,
    notify: page.feedback.notify,
    setFirstRefresh,
    rateLimitsRead: page.rateLimitsRead,
    clearStaleLocksOnSnapshot: page.locks.clearStaleLocksOnSnapshot,
    announceAutoMerged,
    setNavCounts,
    syncQueuedActions: page.syncQueuedActions,
    settleQueuedCancels: page.queuedCancel.settle,
    withAutoUpdateChoices: page.autoUpdate.withChoices,
    withAutoMergeChoices: page.autoMergeChoice.withChoices,
    offerDrafts: (pulls, hidden) =>
      Filters.offerDrafts(page.reads.draftsButton, pulls, hidden),
    syncDraftsToggle: page.reads.syncDraftsToggle,
    hiddenPulls: page.hiddenPulls,
    store: page.dashboard,
    syncServerRequests: page.serverRequests.sync,
    cancelRenovateRebaseState: page.cancelRenovateRebaseState,
    keepOnlyWaits: page.waits.keepOnly,
    followPullChecks: page.pullChecks.follow,
    evictReruns: page.reruns.evict,
    updateSharedFilterOptions: page.updateSharedFilterOptions,
    restoreSharedControls: page.sharedControls.restoreFromSnapshot,
    ingestPulls: page.prRows.ingest,
    renderPRBoard: page.renderPRBoard,
    keepFocusAcross: page.keepFocusAcross,
    openAddressed: page.following.openAddressed,
    openAddressedIssue: page.following.openAddressedIssue,
    issuesView: page.issuesView,
    ingestIssues: page.issueRows.ingest,
    setIssueBoardItems: page.issueBoard.setItems,
    followIssueDialog: page.followIssueDialog,
    followReadOnlyPull: page.followReadOnlyPull,
    renderBoth: page.renderBoth,
  });
}
