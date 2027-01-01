// What the page wires for the header's bulk actions, the actions queued for a
// rate limit's reset and the row checks with their dialog, in the order the
// inline code made them. The bulk actions send a row through its own action and
// ask the queue offer for the rows a limit holds, so the two sit together; the
// row checks come last and share the rerun state. Dashboard.svelte passes in
// what it has made; the bulk buttons and dialogs, the page's view and pause
// flag and the boards, made later or changed by the page, are read when used.
// Moved out of startDashboard (#6994).

import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { readOnlyBecauseRateLimited } from '#lib/features/actions/index.js';
import {
  type BulkButtons,
  type BulkDialogs,
  createPageKeep,
  probeRerunnable,
  wireBulkActions,
} from '#lib/features/bulk-actions/index.js';
import { focusFilterBar } from '#lib/features/filters/index.js';
import { pullRunnerNotice } from '#lib/features/needs-you/index.js';
import {
  createPullChecks,
  createRowFolds,
  rowFoldsPage,
} from '#lib/features/pipeline/index.js';
import type {
  createFooterButtons,
  createKeepPlace,
} from '#lib/features/rows/index.js';
import type { lazyPipelineDialog } from '#lib/lazy-pipeline-dialog.svelte.js';
import type { createPageTeardown } from '#lib/page/page-teardown.js';
import type { wireActionFeedback } from '#lib/page/wire-action-feedback.js';
import type { wireBanners } from '#lib/page/wire-banners.js';
import type { wireBoardHolds } from '#lib/page/wire-board-holds.js';
import type { wireBoardReads } from '#lib/page/wire-board-reads.js';
import type { wireBoardRows } from '#lib/page/wire-board-rows.js';
import type { wireBoards } from '#lib/page/wire-boards.js';
import type { wireDetailsDialog } from '#lib/page/wire-details-dialog.js';
import type { wirePullActions } from '#lib/page/wire-pull-actions.js';
import type { wirePullChoices } from '#lib/page/wire-pull-choices.js';
import { wireQueuedActions } from '#lib/page/wire-queued-actions.js';
import type { wireRowChips } from '#lib/page/wire-row-chips.js';
import { buttonEl } from '#lib/ui/dom.js';

type BulkPage = Parameters<typeof wireBulkActions<PullRequestItem>>[0];
type Actions = ReturnType<typeof wirePullActions>;
type Choices = ReturnType<typeof wirePullChoices>;
type Chips = ReturnType<typeof wireRowChips>;
type Feedback = ReturnType<typeof wireActionFeedback>;
type Details = ReturnType<typeof wireDetailsDialog>;
type Place = ReturnType<typeof createKeepPlace>;

export type BulkQueueChecksPage = {
  // Read once, when this is called: the page has made them already.
  feedback: Feedback['feedback'];
  locks: Feedback['locks'];
  reads: ReturnType<typeof wireBoardReads>;
  feed: ReturnType<typeof wireBoardReads>['feed'];
  reruns: Details['reruns'];
  footerButtons: ReturnType<typeof createFooterButtons>;
  ciModel: Chips['ciModel'];
  stateClaim: Chips['stateClaim'];
  showError: ReturnType<typeof wireBanners>['showError'];
  destroyed: ReturnType<typeof createPageTeardown>['destroyed'];
  keepPlace: Place['keepPlace'];
  keepFocusAcross: Place['keepFocusAcross'];
  holds: ReturnType<typeof wireBoardHolds>['holds'];
  issueShown: ReturnType<typeof wireBoardRows>['issueShown'];
  renderPRBoard: Choices['renderPRBoard'];
  redrawAccepted: Choices['redrawAccepted'];
  rebaseRequested: Choices['rebaseRequested'];
  updateBranchState: Actions['updateBranchState'];
  dependabotActionState: Actions['dependabotActionState'];
  renovateRebaseState: Actions['renovateRebaseState'];
  updateRequested: Actions['updateRequested'];
  updateBranchHidden: Actions['updateBranchHidden'];
  doDependabotAction: Actions['doDependabotAction'];
  doRenovateRebase: Actions['doRenovateRebase'];
  doUpdateBranch: Actions['doUpdateBranch'];
  // Read when used: what the page reads from the store is live.
  dashboard: {
    readonly forges: ReturnType<BulkPage['forges']>;
    readonly pulls: readonly PullRequestItem[];
    readonly offlineRunners: Parameters<typeof pullRunnerNotice>[2];
    readonly pageAutoUpdate?: Parameters<
      typeof createPageKeep
    >[0]['dashboard']['pageAutoUpdate'];
  };
  // Read when used: the page's own state, or made later by the page.
  bulkButtons: () => BulkButtons | undefined;
  bulkDialogs: () => BulkDialogs | undefined;
  pipeline: ReturnType<typeof lazyPipelineDialog>;
  view: () => string;
  livePaused: () => boolean;
  prBoard: () => ReturnType<typeof wireBoards>['prBoard'];
  issueBoard: () => ReturnType<typeof wireBoards>['issueBoard'];
};

export function wireBulkQueueChecks(page: BulkQueueChecksPage) {
  const {
    feedback,
    locks,
    reads,
    feed,
    reruns,
    footerButtons,
    ciModel,
    stateClaim,
    showError,
    destroyed,
    keepPlace,
    keepFocusAcross,
    holds,
    issueShown,
    dashboard,
    renderPRBoard,
    redrawAccepted,
    rebaseRequested,
    updateBranchState,
    dependabotActionState,
    renovateRebaseState,
    updateRequested,
    updateBranchHidden,
    doDependabotAction,
    doRenovateRebase,
    doUpdateBranch,
  } = page;

  // ---- the header's bulk actions: each row goes through its own action ----
  const bulkActions = wireBulkActions<PullRequestItem>({
    buttons: () => page.bulkButtons(),
    dialogs: () => page.bulkDialogs(),
    key: prKey,
    say: (kind, line) => page.bulkDialogs()?.say(kind, line),
    notify: feedback.notify,
    // A run's rows are silent unless they fail (#6190).
    quietly: (send) => feedback.quietly(send),
    focusElsewhere: () => focusFilterBar(),
    redraw: () => keepFocusAcross(renderPRBoard),
    finished: () => renderPRBoard(),
    forges: () => dashboard.forges,
    locks: {
      update: () => updateBranchState,
      rerun: () => reruns.state,
      renovate: () => renovateRebaseState,
      dependabot: () => dependabotActionState,
    },
    queue: (rows) => queueForResets(rows),
    keep: createPageKeep({ dashboard, feed: () => feed }),
    rebase: {
      requested: rebaseRequested,
      askDependabot: (item) =>
        doDependabotAction(item, 'rebase', buttonEl('row-action')),
      askRenovate: (item) => doRenovateRebase(item),
    },
    update: {
      updating: updateRequested,
      controlsHidden: updateBranchHidden,
      ask: (item) =>
        doUpdateBranch(item, buttonEl('row-action'), { refresh: false }),
      refresh: () => void feed.refreshQuietly(undefined, false),
    },
    rerun: {
      lockReason: (forge, item) =>
        locks.proactiveActionLockReason(item ?? { forge })?.reason,
      queued: (item) => reruns.queued(item),
      // A rerun still being asked for is as taken as a queued one.
      requesting: (item) => reruns.state[prKey(item)]?.phase === 'requesting',
      probe: probeRerunnable,
      ask: (item) => reruns.send(item, false),
    },
  });

  // ---- queue a safe action for the rate limit reset (#756) ----
  // The waiting chip, the offer, its request and the cancel, and the toast for
  // how a queued action ended, in wire-queued-actions.ts.
  const {
    queuedCancel,
    queueOffer,
    queueForResets,
    queueActionCell,
    queuedWaitChip,
    queuedCancelButton,
    syncQueuedActions,
  } = wireQueuedActions({
    feedback,
    redraw: redrawAccepted,
    lock: (item) => locks.proactiveActionLockReason(item),
    actionsOpen: (item) => stateClaim(item).actionsOpen,
    showError: (text) => showError(text),
    refresh: (keepFocus) => reads.refreshNow(keepFocus),
    button: (offer) => footerButtons.queue(offer),
  });

  // ---- row checks and their dialog, in features/pipeline ----
  const rowFolds = createRowFolds(
    rowFoldsPage({
      find: (key) => page.prBoard().find(key) as PullRequestItem | undefined,
      destroyed,
      view: () => page.view(),
      paused: () => page.livePaused(),
      frozen: () => holds.freezes(),
      pointerRests: () => holds.pointer.restsOnList(),
      keepPlace,
      keepFocusAcross,
      drawIssues: () => page.issueBoard().setItems(issueShown.items, true),
      drawPulls: renderPRBoard,
    }),
  );
  const checks = createPullChecks({
    dialog: () => page.pipeline.dialog,
    pulls: () => dashboard.pulls,
    paused: () => page.livePaused(),
    draw: () => renderPRBoard(),
    folds: rowFolds,
    pillFor: (item, fold) => ciModel(item, fold).model,
    notice: (item, pill) =>
      pullRunnerNotice(item, pill?.word === 'Queued', dashboard.offlineRunners),
    rerunState: reruns.state,
    rerunQueued: reruns.queued,
    sendRerun: reruns.send,
    proactiveLock: (item) => locks.proactiveActionLockReason(item),
    hiddenByRateLimit: readOnlyBecauseRateLimited,
    lockedButton: (label, lock) =>
      locks.lockedActionButton(label, lock, undefined, ''),
  });

  // Whatever opens a row's checks waits for the dialog, which loads late.
  const open = (...of: Parameters<typeof checks.open>) =>
    page.pipeline.ready(checks.open, ...of).catch((error: unknown) => {
      const message = "Couldn't load the checks. Reload the page to try again.";
      page.feedback.notify({ title: 'Checks', message, announce: message });
      // Rethrown for the chunk-reload guard.
      throw error;
    });
  const pullChecks = { ...checks, open };

  return {
    bulkActions,
    queuedCancel,
    queueOffer,
    queueActionCell,
    queuedWaitChip,
    queuedCancelButton,
    syncQueuedActions,
    rowFolds,
    pullChecks,
  };
}
