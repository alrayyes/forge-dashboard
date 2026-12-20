// What the page wires for what a pull request's row says about it: the chips and
// the CI pill, what the forge's health lets a row claim, what a row waits on and
// the wait chips that come of it. They join features/rows and features/actions,
// so the wiring sits here. Their facts reach one another in a ring (the chips
// read the claims and the waits, the waits read the pill the chips make), so
// each is made in the order below and the ring is closed by functions read when
// used. Dashboard.svelte passes in the rest the same way, because the locks, the
// offers and the folds are made around it. Moved out of startDashboard (#6994).

import type { PullRequestItem } from '#lib/data/wire.js';
import { createRowWaitChips } from '#lib/features/actions/index.js';
import { createRowChips, createRowWaits } from '#lib/features/rows/index.js';
import { createRowClaims } from '#lib/row-claims.js';

type ChipsPage = Parameters<typeof createRowChips>[0];
type WaitsPage = Parameters<typeof createRowWaits>[0];
type WaitChipsPage = Parameters<typeof createRowWaitChips>[0];

export type RowChipsPage = {
  // The open dialog's jobs and the jobs of the rows the page watches.
  pipelineLive: ChipsPage['pipelineLive'];
  rowFolds: ChipsPage['rowFolds'];
  idScope: ChipsPage['idScope'];
  forges: ChipsPage['forges'];
  statusAreaId: ChipsPage['statusAreaId'];
  openPipelineDialog: ChipsPage['openPipelineDialog'];
  proactiveActionLockReason: ChipsPage['proactiveActionLockReason'];
  rowUpdateBranchOffer: ChipsPage['rowUpdateBranchOffer'];
  updateRequested: ChipsPage['updateRequested'];
  fixRequested: ChipsPage['fixRequested'];
  queuedLive: ChipsPage['queuedLive'];
  checkingLineShown: ChipsPage['checkingLineShown'];
  // Read once, when this is called: the page has made them already.
  isSettled: WaitChipsPage['isSettled'];
  ago: Parameters<typeof createRowClaims>[0]['ago'];
  hiddenByRateLimit: WaitsPage['hiddenByRateLimit'];
  tipId: WaitChipsPage['tipId'];
  mergePhase: WaitsPage['mergePhase'];
  // Draws the rows and the dialog again once a wait has run long.
  redraw: WaitsPage['redraw'];
  cancelOpen: WaitChipsPage['cancelOpen'];
  enableOffered: WaitChipsPage['enableOffered'];
};

export function wireRowChips(page: RowChipsPage) {
  const chips = createRowChips({
    pipelineLive: () => page.pipelineLive(),
    rowFolds: () => page.rowFolds(),
    idScope: () => page.idScope(),
    stateClaim: (item) => stateClaim(item),
    openPipelineDialog: (item) => page.openPipelineDialog(item),
    proactiveActionLockReason: (item) => page.proactiveActionLockReason(item),
    isSettled: (item) => page.isSettled(item),
    rowUpdateBranchOffer: (item) => page.rowUpdateBranchOffer(item),
    // A Merge confirming or running holds its place, with no Update beside it.
    mergeBusy: (item) =>
      ['confirming', 'merging'].includes(page.mergePhase(item) ?? ''),
    updateRequested: (item) => page.updateRequested(item),
    fixRequested: (item) => page.fixRequested(item),
    queuedLive: (queued) => page.queuedLive(queued),
    checkingLineShown: (item) => page.checkingLineShown(item),
    forges: () => page.forges(),
    ciWaitIsStale: (item) => waits.ciWaitIsStale(item),
    armedSaysCiWait: (item) => waits.armedSaysCiWait(item),
    mergeWaitOf: (item) => waits.mergeWaitOf(item),
    statusAreaId: (item) => page.statusAreaId(item),
  });

  const { stateClaim, claimed } = createRowClaims({
    forges: () => page.forges(),
    ago: page.ago,
  });

  const waits = createRowWaits({
    ciModel: chips.ciModel,
    isSettled: (pr: PullRequestItem) => page.isSettled(pr),
    idScope: () => page.idScope(),
    mergePhase: (pr) => page.mergePhase(pr),
    proactiveActionLockReason: (pr) => page.proactiveActionLockReason(pr),
    hiddenByRateLimit: page.hiddenByRateLimit,
    redraw: () => page.redraw(),
  });

  const waitChips = createRowWaitChips({
    autoMergeCiWaitIsStale: waits.autoMergeCiWaitIsStale,
    isSettled: page.isSettled,
    cancelOpen: (pr) => page.cancelOpen(pr),
    tipId: page.tipId,
    rowWaitOf: waits.rowWaitOf,
    enableOffered: (pr) => page.enableOffered(pr),
  });

  return { ...chips, stateClaim, claimed, waits, ...waitChips };
}
