// What Dashboard.svelte hands wireDetailsDialog: which page function each cell,
// offer, lock and redraw of the details dialog reads. What the page makes after
// the dialog (the actions, the board, the bulk and queue stores) comes in
// through `late`, read at each call, so the dialog binds before they exist.
// Moved out of startDashboard (#6994).

import type { PullRequestItem } from '#lib/data/wire.js';
import type { wireActionFeedback } from '#lib/page/wire-action-feedback.js';
import type { wireBulkQueueChecks } from '#lib/page/wire-bulk-queue-checks.js';
import type { DetailsDialogPage } from '#lib/page/wire-details-dialog.js';
import type { wirePullActions } from '#lib/page/wire-pull-actions.js';
import type { wirePullChoices } from '#lib/page/wire-pull-choices.js';
import type { wireRowCells } from '#lib/page/wire-row-cells.js';
import type { wireRowChips } from '#lib/page/wire-row-chips.js';

type Page = DetailsDialogPage;
type Feedback = ReturnType<typeof wireActionFeedback>;
type Actions = ReturnType<typeof wirePullActions>;
type Choices = ReturnType<typeof wirePullChoices>;
type Queue = ReturnType<typeof wireBulkQueueChecks>;
type Chips = ReturnType<typeof wireRowChips>;
type Reopen = Page['boardDialog']['reopen'];

// Made before the dialog, so read as values.
export type DetailsAdapterNow = {
  dialog: Page['dialog'];
  ids: { scoped: <T>(build: () => T) => T };
  isSettled: Page['boardDialog']['footer']['isSettled'];
  footerButtons: ReturnType<typeof wireRowCells>['footerButtons'];
  feedback: Feedback['feedback'];
  feedbackUI: Feedback['feedbackUI'];
  failAction: Feedback['failAction'];
  locks: Feedback['locks'];
  reads: {
    refreshBoard: () => Promise<unknown>;
    refreshNow: () => Promise<unknown>;
  };
  mergeBusy: (item: PullRequestItem) => boolean;
  mergeState: Record<string, Parameters<Actions['dialogOffer']>[1]>;
  ciPillProps: Page['header']['ciPillProps'];
  mergeFacts: Page['header']['mergeFacts'];
  attributeChips: Page['header']['attributeChips'];
  statusModel: Page['header']['statusModel'];
  claimed: Page['header']['claimed'];
  armedChipOf: Chips['armedChipOf'];
  linkedCi: NonNullable<Page['following']['linkedCi']>;
  keepFocusAcross: (draw: () => void) => void;
  dashboard: Page['following']['dashboard'];
  pullsView: Page['following']['pullsView'];
  hiddenPulls: Page['following']['hidden'];
  search: string;
  findAction: (
    item: PullRequestItem,
    action: Parameters<Page['footerCells']['hasAction']>[1],
  ) => unknown;
  primaryAction: (
    item: PullRequestItem,
  ) =>
    | { action: ReturnType<Page['boardDialog']['footer']['primary']> }
    | undefined;
  dedupeRetryButtons: Page['boardDialog']['footer']['dedupeRetryButtons'];
  actionRef: Reopen['ref'];
  detailsContext: Reopen['context'];
  rerunBlockedLock: Page['reruns']['blockedLock'];
  postRerunChecks: Page['reruns']['post'];
  holdMs: number;
  queueVerbs: Page['footerCells']['verbs'];
  prKey: (item: PullRequestItem) => string;
};

// Made after the dialog; each is read when a callback runs.
export type DetailsAdapterLate = {
  mergeOffer: Actions['mergeOffer'];
  mergeActionCell: Actions['mergeActionCell'];
  rowUpdateBranchOffer: Actions['rowUpdateBranchOffer'];
  statusFix: Actions['statusFix'];
  dependabotActionButton: Actions['dependabotActionButton'];
  renovateRebaseActionCell: Actions['renovateRebaseActionCell'];
  cancelRenovateRebaseCell: Actions['cancelRenovateRebaseCell'];
  dialogOffer: Actions['dialogOffer'];
  closeActionCell: Actions['closeActionCell'];
  queueActionCell: Queue['queueActionCell'];
  queuedCancel: Queue['queuedCancel'];
  queuedCancelButton: Queue['queuedCancelButton'];
  bulkActions: Queue['bulkActions'];
  pullChecks: Queue['pullChecks'];
  autoUpdate: Choices['autoUpdate'];
  hideActionCells: Choices['hideActionCells'];
  renderPRBoard: Choices['renderPRBoard'];
  prRows: { restoreReopened: Reopen['restore'] };
  prBoard: { find: (key: string) => unknown };
};

export function createDetailsPage(
  now: DetailsAdapterNow,
  late: () => DetailsAdapterLate,
): DetailsDialogPage {
  return {
    dialog: now.dialog,
    // The cells of the dialog's footer; each is made further down.
    footerCells: {
      merge: (item) => {
        const mergeNow = late().mergeOffer(item);
        return mergeNow ? now.footerButtons.merge(mergeNow) : null;
      },
      dependabotRebase: (item) => late().statusFix.dependabotCell(item),
      hasAction: (item, action) => !!now.findAction(item, action),
      dependabotRecreate: (item) =>
        late().dependabotActionButton(item, 'recreate'),
      renovateRebase: (item) => late().renovateRebaseActionCell(item),
      cancelRenovateRebase: (item) => late().cancelRenovateRebaseCell(item),
      queueCell: (item) => late().queueActionCell(item),
      liveQueued: (queued) => late().queuedCancel.live(queued),
      cancelQueued: (item, q, text) => late().queuedCancelButton(item, q, text),
      verbs: now.queueVerbs,
      hideCells: (item) => late().hideActionCells(item),
    },
    boardDialog: {
      find: (key) => late().prBoard.find(key) as PullRequestItem | undefined,
      scoped: (build) => now.ids.scoped(build),
      offersAutoMerge: (item) =>
        !!late().dialogOffer(item, now.mergeState[now.prKey(item)]),
      chrome: {
        option: (item) => late().autoUpdate.option(item),
        autoMerge: (item) =>
          late().dialogOffer(item, now.mergeState[now.prKey(item)]),
        inlineLines: (key) => now.feedbackUI.inlineLines(key),
      },
      footer: {
        isSettled: (item) => now.isSettled(item),
        settledBadge: (item) => late().mergeActionCell(item),
        primary: (item) => now.primaryAction(item)?.action,
        close: (item) => late().closeActionCell(item),
        // None while Merge asks to be confirmed or is running, nor once one is
        // asked for, as on the row (#8472).
        updateBranch: (item) => {
          if (now.mergeBusy(item)) return null;
          const offer = late().rowUpdateBranchOffer(item);
          return offer ? now.footerButtons.updateBranch(offer) : null;
        },
        dedupeRetryButtons: (holder) => now.dedupeRetryButtons(holder),
      },
      buttons: { settle: (drawn) => now.footerButtons.settle(drawn) },
      reopen: {
        get feedback() {
          return now.feedback;
        },
        failAction: (...args) => now.failAction(...args),
        ref: (item) => now.actionRef(item),
        context: (item, key, action) => now.detailsContext(item, key, action),
        rateLimitedReason: (forge) => now.locks.rateLimitedReason(forge),
        restore: (item) => late().prRows.restoreReopened(item),
        refresh: () => now.reads.refreshBoard(),
      },
    },
    header: {
      ciPillProps: now.ciPillProps,
      mergeFacts: now.mergeFacts,
      attributeChips: now.attributeChips,
      statusModel: now.statusModel,
      // Built in the dialog's scope, so the ids are the ones the footer's
      // buttons are described by (#4531).
      inDialogScope: <T>(build: () => T): T => now.ids.scoped(build),
      isSettled: (item) => now.isSettled(item),
      claimed: (pill, item) => now.claimed(pill, item),
      armedChipOf: (item) => now.armedChipOf(item),
      hasAutoMergeSwitch: (item) =>
        !!late().dialogOffer(item, now.mergeState[now.prKey(item)]),
    },
    reruns: {
      holdMs: now.holdMs,
      pulls: () => now.dashboard.pulls,
      post: now.postRerunChecks,
      proactiveLock: (item) => now.locks.proactiveActionLockReason(item),
      blockedLock: (item) => now.rerunBlockedLock(item),
      lockedButton: (label, lock) => now.locks.lockedActionButton(label, lock),
      markSent: (key) => late().bulkActions.markSent('rerun', key),
      redraw: (key) => {
        late().pullChecks.syncRerun(key);
        now.keepFocusAcross(late().renderPRBoard);
      },
      dismissed: () => late().renderPRBoard(),
      announce: (message) => now.feedback.announce(message),
    },
    following: {
      dashboard: now.dashboard,
      pullsView: now.pullsView,
      search: now.search,
      linkedCi: (...args) => now.linkedCi(...args),
      openChecks: (item, opener) => late().pullChecks.open(item, opener),
      hidden: now.hiddenPulls,
      announce: (text) => now.feedback.announce(text),
      refresh: () => now.reads.refreshNow(),
      locks: {
        proactiveActionLockReason: ({ forge }) =>
          now.locks.proactiveActionLockReason({ forge }),
        rateLimitedReason: (forge) => now.locks.rateLimitedReason(forge),
      },
    },
  };
}
