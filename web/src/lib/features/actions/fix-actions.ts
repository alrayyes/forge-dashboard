// What the page wires for the three requests that bring a pull request up to
// date: Update branch, the Dependabot rebase and Recreate, and the Renovate
// rebase, plus the record of what each has asked of the server. Dashboard.svelte
// passes in the board's effects, so this holds each action's state map and the
// order they are made in, and none of the page's other state. Moved out of
// startDashboard (#6994).

import type { createBoardReads } from '#lib/board-reads.js';
import { updateRequestedIn } from '#lib/data/behind-signals.js';
import type { createDashboardFeed } from '#lib/data/dashboard-feed.js';
import type { ActionState, DashboardSnapshot } from '#lib/data/wire.js';
import type { FeedbackStore } from '#lib/feedback.js';
import * as dismissHandlers from '#lib/ui/dismiss-handlers.js';
import { buttonEl } from '#lib/ui/dom.js';
import type { createActionLocks } from './action-locks.js';
import { createDependabot } from './dependabot.js';
import { createRenovate } from './renovate.js';
import { createServerRequests } from './server-requests.js';
import { createUpdateBranch } from './update-branch.js';

type Doc = Parameters<typeof dismissHandlers.dismissBotMenu>[0];
type UpdateBranchPage = Parameters<typeof createUpdateBranch>[0];
type DependabotPage = Parameters<typeof createDependabot>[0];

export type FixActionsPage = {
  locks: Pick<
    ReturnType<typeof createActionLocks>,
    | 'lockableMap'
    | 'proactiveActionLockReason'
    | 'retryLockedAction'
    | 'lockedActionButton'
  >;
  feedback: FeedbackStore;
  // The Dependabot Recreate step's own state, kept by the confirm step.
  recreateState: Record<string, ActionState>;
  // The header's bulk buttons: a row asked for outside a run, and the counts.
  bulk: {
    markSent: (kind: 'update' | 'rebase', key: string) => void;
    draw: () => void;
  };
  render: () => void;
  keepFocusAcross: (draw: () => void) => void;
  focusWaitChip: UpdateBranchPage['focusWaitChip'];
  refusal: UpdateBranchPage['refusal'];
  conflictReason: UpdateBranchPage['conflictReason'];
  heldForReset: UpdateBranchPage['heldForReset'];
  earlierWhyId: DependabotPage['earlierWhyId'];
  statusAreaId: DependabotPage['statusAreaId'];
  scope: () => string;
  armConfirm: DependabotPage['armConfirm'];
  confirmArm: DependabotPage['confirmArm'];
  // The row's own Rebase, drawn into the details dialog's footer.
  footerButton: DependabotPage['button'];
  reads: Pick<
    ReturnType<typeof createBoardReads<DashboardSnapshot>>,
    'apply' | 'refreshBoard' | 'refreshSnapshot'
  >;
  feed: Pick<ReturnType<typeof createDashboardFeed>, 'refreshQuietly' | 'seq'>;
  // The pull requests the board draws now.
  shown: Parameters<typeof createServerRequests>[0]['shown'];
  // Whether the row is drawn in the details dialog.
  inDialog: () => boolean;
  doc: Doc;
  signal: AbortSignal;
};

export function wireFixActions(page: FixActionsPage) {
  const { locks, feedback } = page;

  // ---- pull request update-branch action ----
  // Its own state map, parallel to the merge one: a Forgejo pull request can
  // be mergeable and behind at once, so both actions can show on the same row
  // and need independent lock and in-flight state.
  const updateBranchState = locks.lockableMap();
  const updateRequested = updateRequestedIn(updateBranchState);

  const {
    send: doUpdateBranch,
    hidden: updateBranchHidden,
    rowOffer: rowUpdateBranchOffer,
    cell: updateBranchActionCell,
  } = createUpdateBranch({
    states: updateBranchState,
    feedback,
    markSent: (key) => page.bulk.markSent('update', key),
    queuedInfo: (item) => serverRequests.queuedInfo(item),
    confirm: (key) => serverRequests.confirm(updateBranchState, key),
    redrawButtons: () => page.bulk.draw(),
    redraw: () => page.keepFocusAcross(page.render),
    focusWaitChip: page.focusWaitChip,
    refresh: () => page.feed.refreshQuietly(undefined, false),
    refreshSnapshot: page.reads.refreshSnapshot,
    applySnapshot: page.reads.apply,
    refusal: page.refusal,
    proactiveLock: (item) => locks.proactiveActionLockReason(item),
    retryLockedAction: () => locks.retryLockedAction(),
    lockedButton: (...args) => locks.lockedActionButton(...args),
    conflictReason: page.conflictReason,
    heldForReset: page.heldForReset,
  });

  // ---- Dependabot rebase/recreate actions ----
  // Keyed by `${prKey}:${action}`, not just prKey: Rebase and Recreate are
  // independent actions on the same pull request, each with its own in-flight
  // and locked state, so one locking can't hide the other still being clickable.
  const dependabotActionState = locks.lockableMap();

  const {
    send: doDependabotAction,
    command: dependabotCommand,
    button: dependabotActionButton,
    offer: dependabotOffer,
    closeMenu: closeBotMenu,
    isMenuOpen: isBotMenuOpen,
  } = createDependabot({
    states: dependabotActionState,
    recreateState: page.recreateState,
    feedback,
    markSent: (key) => page.bulk.markSent('rebase', key),
    queuedInfo: (item) => serverRequests.queuedInfo(item),
    confirm: (key) => serverRequests.confirm(dependabotActionState, key),
    render: () => page.render(),
    redraw: () => page.keepFocusAcross(page.render),
    focusWaitChip: page.focusWaitChip,
    refusal: page.refusal,
    proactiveLock: (item) => locks.proactiveActionLockReason(item),
    scope: () => page.scope(),
    statusAreaId: (item) => page.statusAreaId(item),
    earlierWhyId: page.earlierWhyId,
    armConfirm: (kind, item) => page.armConfirm(kind, item),
    confirmArm: () => page.confirmArm(),
    button: (offer) => page.footerButton(offer),
  });

  dismissHandlers.dismissBotMenu(page.doc, {
    isOpen: isBotMenuOpen,
    close: closeBotMenu,
    signal: page.signal,
  });

  // ---- Renovate rebase action ----
  // Unlike Dependabot, Renovate runs on both forges and has only the one
  // trigger (no separate "recreate"): the server resolves which label to add
  // from the signed-in user's own saved setting, so the request carries no
  // action field.
  const renovateRebaseState = locks.lockableMap();
  const cancelRenovateRebaseState = locks.lockableMap();
  const {
    send: doRenovateRebase,
    offer: rowRenovateRebase,
    cell: renovateRebaseActionCell,
    cancelOffer: cancelRenovateRebaseOffer,
    cancelCell: cancelRenovateRebaseCell,
  } = createRenovate({
    states: renovateRebaseState,
    cancelStates: cancelRenovateRebaseState,
    feedback,
    markSent: (key) => page.bulk.markSent('rebase', key),
    drawCounts: () => page.bulk.draw(),
    queuedInfo: (item) => serverRequests.queuedInfo(item),
    confirm: (key) => serverRequests.confirm(renovateRebaseState, key),
    redraw: () => page.keepFocusAcross(page.render),
    refresh: () => page.reads.refreshBoard(true),
    focusWaitChip: page.focusWaitChip,
    refusal: page.refusal,
    proactiveLock: (item) => locks.proactiveActionLockReason(item),
    lockedButton: (label, reason) => locks.lockedActionButton(label, reason),
    requestedCell: (rebase) => serverRequests.requestedCell(rebase),
  });

  // The page only calls this after its setup, so it can sit below the three
  // actions whose states it follows.
  const serverRequests = createServerRequests({
    states: {
      dependabot: dependabotActionState,
      renovate: renovateRebaseState,
      updateBranch: updateBranchState,
    },
    feedback,
    seq: () => page.feed.seq,
    shown: page.shown,
    retry: {
      dependabot: (item, action) =>
        doDependabotAction(item, action, buttonEl('row-action')),
      renovate: (item) => doRenovateRebase(item),
      updateBranch: (item) => doUpdateBranch(item, buttonEl('row-action')),
    },
    inDialog: () => page.inDialog(),
    lockedButton: (label, reason) => locks.lockedActionButton(label, reason),
  });

  return {
    updateBranchState,
    updateRequested,
    doUpdateBranch,
    updateBranchHidden,
    rowUpdateBranchOffer,
    updateBranchActionCell,
    dependabotActionState,
    doDependabotAction,
    dependabotCommand,
    dependabotActionButton,
    dependabotOffer,
    renovateRebaseState,
    cancelRenovateRebaseState,
    doRenovateRebase,
    rowRenovateRebase,
    renovateRebaseActionCell,
    cancelRenovateRebaseOffer,
    cancelRenovateRebaseCell,
    serverRequests,
  };
}
