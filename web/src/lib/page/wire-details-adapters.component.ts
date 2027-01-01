import { expect, test, vi } from 'vitest';
import { createDetailsPage } from './wire-details-adapters';

// What the page hands the details dialog: each adapter reads the page function
// when it is called, so one made after the dialog is still the one used. Moved
// out of Dashboard.svelte (#6994).

const item = { forge: 'github', repo: 'a/b', number: 3 };

// The page's pieces as fakes; any can be swapped through `late`.
function build(over: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const note = (name: string, result?: unknown) =>
    vi.fn((...args: unknown[]) => {
      calls.push(name + JSON.stringify(args));
      return result;
    });
  const makeLate = (over: Record<string, unknown> = {}) => ({
    mergeOffer: note('mergeOffer', { id: 'offer' }),
    mergeActionCell: note('mergeActionCell', 'settled'),
    rowUpdateBranchOffer: note('updateOffer', 'uo'),
    statusFix: { dependabotCell: note('dependabotCell', 'dep') },
    dependabotActionButton: note('dependabotActionButton', 'rec'),
    renovateRebaseActionCell: note('renovateRebase', 'rr'),
    cancelRenovateRebaseCell: note('cancelRenovate', 'crr'),
    dialogOffer: note('dialogOffer', undefined),
    closeActionCell: note('close', 'closeCell'),
    queueActionCell: note('queue', 'qc'),
    queuedCancel: { live: note('live', true) },
    queuedCancelButton: note('cancelQueued', 'cq'),
    bulkActions: { markSent: note('markSent') },
    pullChecks: { open: note('open'), syncRerun: note('syncRerun') },
    autoUpdate: { option: note('option', 'opt') },
    hideActionCells: note('hide', 'hidden'),
    renderPRBoard: note('renderPRBoard'),
    prRows: { restoreReopened: note('restore') },
    prBoard: { find: note('find', { number: 3 }) },
    ...over,
  });
  const late = makeLate(over);
  const now = {
    dialog: () => undefined,
    ids: { scoped: <T>(b: () => T) => b() },
    isSettled: note('isSettled', true),
    footerButtons: {
      merge: note('merge', 'mergeButton'),
      updateBranch: note('updateButton', 'ub'),
      settle: note('settle', 'settled'),
    },
    feedback: { announce: note('announce'), tag: 'fb' },
    feedbackUI: { inlineLines: note('inlineLines', ['l']) },
    failAction: note('failAction'),
    locks: {
      proactiveActionLockReason: note('proactive', 'lock'),
      rateLimitedReason: note('rateLimited', 'rl'),
      lockedActionButton: note('lockedButton', 'lb'),
    },
    reads: {
      refreshBoard: note('refreshBoard'),
      refreshNow: note('refreshNow'),
    },
    mergeState: { 'github/a/b#3': { phase: 'x' } },
    mergeBusy: () => false,
    ciPillProps: note('ciPill'),
    mergeFacts: note('mergeFacts'),
    attributeChips: note('attributeChips'),
    statusModel: note('statusModel'),
    claimed: note('claimed', 'cl'),
    armedChipOf: note('armedChipOf', 'ac'),
    linkedCi: note('linkedCi', 'ci'),
    keepFocusAcross: (draw: () => void) => {
      calls.push('keepFocus');
      draw();
    },
    dashboard: { pulls: ['p'] },
    pullsView: true,
    hiddenPulls: {},
    search: '?x',
    findAction: note('findAction', undefined),
    primaryAction: note('primary', { action: 'merge' }),
    dedupeRetryButtons: note('dedupe', 'dd'),
    actionRef: note('actionRef', 'ref'),
    detailsContext: note('context', 'ctx'),
    rerunBlockedLock: note('rerunBlocked', 'rb'),
    postRerunChecks: note('post'),
    holdMs: 7,
    queueVerbs: { v: 1 },
    prKey: () => 'github/a/b#3',
  };
  let current = late;
  const page = createDetailsPage(now as never, () => current as never);
  return {
    page,
    now,
    late,
    makeLate,
    calls,
    swap: (next: typeof late) => (current = next),
  };
}

test('the merge cell is null without an offer and the footer button with one', () => {
  const t = build();
  expect(t.page.footerCells.merge(item as never)).toBe('mergeButton');
  expect(t.now.footerButtons.merge).toHaveBeenCalledWith({ id: 'offer' });
  const none = build({ mergeOffer: vi.fn(() => null) });
  expect(none.page.footerCells.merge(item as never)).toBeNull();
  expect(none.now.footerButtons.merge).not.toHaveBeenCalled();
});

test('the footer draws no Update branch without an offer or while Merge is busy', () => {
  const none = build({ rowUpdateBranchOffer: vi.fn(() => null) });
  expect(none.page.boardDialog.footer.updateBranch(item as never)).toBeNull();
  const busy = build();
  busy.now.mergeBusy = () => true;
  expect(busy.page.boardDialog.footer.updateBranch(item as never)).toBeNull();
  expect(busy.now.footerButtons.updateBranch).not.toHaveBeenCalled();
});

test('a footer cell reads the page function made after the dialog', () => {
  const t = build();
  const later = vi.fn(() => ({ id: 'later' }));
  t.swap({ ...t.late, rowUpdateBranchOffer: later } as never);
  expect(t.page.boardDialog.footer.updateBranch(item as never)).toBe('ub');
  expect(t.now.footerButtons.updateBranch).toHaveBeenCalledWith({
    id: 'later',
  });
  expect(t.page.footerCells.dependabotRebase(item as never)).toBe('dep');
  expect(t.page.footerCells.hasAction(item as never, 'merge' as never)).toBe(
    false,
  );
  expect(t.page.footerCells.dependabotRecreate(item as never)).toBe('rec');
  expect(t.late.dependabotActionButton).toHaveBeenCalledWith(item, 'recreate');
  expect(t.page.footerCells.queueCell(item as never)).toBe('qc');
  expect(t.page.footerCells.hideCells(item as never)).toBe('hidden');
  expect(t.page.footerCells.verbs).toEqual({ v: 1 });
  expect(
    t.page.footerCells.cancelQueued(item as never, 'q' as never, 't'),
  ).toBe('cq');
  expect(t.late.queuedCancelButton).toHaveBeenCalledWith(item, 'q', 't');
});

test('the board dialog finds, offers and reopens through the page', () => {
  const t = build();
  const bd = t.page.boardDialog;
  expect(bd.find('k')).toEqual({ number: 3 });
  const scoped = vi.spyOn(t.now.ids, 'scoped');
  expect(bd.scoped(() => 9)).toBe(9);
  expect(scoped).toHaveBeenCalledOnce();
  expect(bd.offersAutoMerge(item as never)).toBe(false);
  expect(t.late.dialogOffer).toHaveBeenCalledWith(item, { phase: 'x' });
  expect(bd.chrome.option(item as never)).toBe('opt');
  expect(bd.chrome.inlineLines('k')).toEqual(['l']);
  expect(bd.footer.primary(item as never)).toBe('merge');
  expect(bd.footer.settledBadge(item as never)).toBe('settled');
  expect(bd.footer.close(item as never)).toBe('closeCell');
  expect(bd.buttons.settle('d' as never)).toBe('settled');
  expect(bd.reopen.feedback).toBe(t.now.feedback);
  bd.reopen.failAction(
    ...(['a', 'b', 'c', 'd'] as never as Parameters<
      typeof bd.reopen.failAction
    >),
  );
  expect(t.now.failAction).toHaveBeenCalledWith('a', 'b', 'c', 'd');
  expect(bd.reopen.rateLimitedReason('github')).toBe('rl');
  bd.reopen.restore(item as never);
  expect(t.late.prRows.restoreReopened).toHaveBeenCalledWith(item);
  bd.reopen.refresh();
  expect(t.now.reads.refreshBoard).toHaveBeenCalled();
  expect(bd.reopen.context(item as never, 'k', 'merge' as never)).toBe('ctx');
});

test('the rerun redraw syncs the checks then keeps focus across the board', () => {
  const t = build();
  t.page.reruns.redraw('k');
  expect(t.late.pullChecks.syncRerun).toHaveBeenCalledWith('k');
  expect(t.calls.indexOf('keepFocus')).toBeGreaterThan(-1);
  expect(t.late.renderPRBoard).toHaveBeenCalled();
  t.page.reruns.dismissed();
  expect(t.late.renderPRBoard).toHaveBeenCalledTimes(2);
  t.page.reruns.markSent('k');
  expect(t.late.bulkActions.markSent).toHaveBeenCalledWith('rerun', 'k');
  expect(t.page.reruns.holdMs).toBe(7);
  expect(t.page.reruns.pulls()).toEqual(['p']);
  expect(t.page.reruns.lockedButton('L', 'x' as never)).toBe('lb');
});

test('the following locks pass only the forge', () => {
  const t = build();
  t.page.following.locks.proactiveActionLockReason({
    forge: 'github',
    repo: 'r',
  } as never);
  expect(t.now.locks.proactiveActionLockReason).toHaveBeenCalledWith({
    forge: 'github',
  });
  t.page.following.refresh();
  expect(t.now.reads.refreshNow).toHaveBeenCalled();
  expect(t.page.following.search).toBe('?x');
});

test('the header builds in the dialog scope and asks the page about the switch', () => {
  const t = build();
  const scoped = vi.spyOn(t.now.ids, 'scoped');
  expect(t.page.header.inDialogScope(() => 5)).toBe(5);
  expect(scoped).toHaveBeenCalledOnce();
  expect(t.page.header.hasAutoMergeSwitch(item as never)).toBe(false);
  expect(t.page.header.armedChipOf(item as never)).toBe('ac');
  expect(t.page.header.claimed('p' as never, item as never)).toBe('cl');
});

// Each page function made after the dialog is read when the callback runs, so
// every one is swapped for a fresh fake and must be the one called.
type T = ReturnType<typeof build>;
type Late = ReturnType<T['makeLate']>;
const reads: [string, (t: T) => unknown, (late: Late) => unknown][] = [
  [
    'footerCells.merge',
    (t) => t.page.footerCells.merge(item as never),
    (l) => l.mergeOffer,
  ],
  [
    'footer.updateBranch',
    (t) => t.page.boardDialog.footer.updateBranch(item as never),
    (l) => l.rowUpdateBranchOffer,
  ],
  [
    'footerCells.dependabotRebase',
    (t) => t.page.footerCells.dependabotRebase(item as never),
    (l) => l.statusFix.dependabotCell,
  ],
  [
    'footerCells.dependabotRecreate',
    (t) => t.page.footerCells.dependabotRecreate(item as never),
    (l) => l.dependabotActionButton,
  ],
  [
    'footerCells.renovateRebase',
    (t) => t.page.footerCells.renovateRebase(item as never),
    (l) => l.renovateRebaseActionCell,
  ],
  [
    'footerCells.cancelRenovateRebase',
    (t) => t.page.footerCells.cancelRenovateRebase(item as never),
    (l) => l.cancelRenovateRebaseCell,
  ],
  [
    'footerCells.queueCell',
    (t) => t.page.footerCells.queueCell(item as never),
    (l) => l.queueActionCell,
  ],
  [
    'footerCells.liveQueued',
    (t) => t.page.footerCells.liveQueued('q' as never),
    (l) => l.queuedCancel.live,
  ],
  [
    'footerCells.cancelQueued',
    (t) => t.page.footerCells.cancelQueued(item as never, 'q' as never, 't'),
    (l) => l.queuedCancelButton,
  ],
  [
    'footerCells.hideCells',
    (t) => t.page.footerCells.hideCells(item as never),
    (l) => l.hideActionCells,
  ],
  [
    'boardDialog.find',
    (t) => t.page.boardDialog.find('k'),
    (l) => l.prBoard.find,
  ],
  [
    'boardDialog.offersAutoMerge',
    (t) => t.page.boardDialog.offersAutoMerge(item as never),
    (l) => l.dialogOffer,
  ],
  [
    'boardDialog.chrome.autoMerge',
    (t) => t.page.boardDialog.chrome.autoMerge(item as never),
    (l) => l.dialogOffer,
  ],
  [
    'header.hasAutoMergeSwitch',
    (t) => t.page.header.hasAutoMergeSwitch(item as never),
    (l) => l.dialogOffer,
  ],
  [
    'boardDialog.chrome.option',
    (t) => t.page.boardDialog.chrome.option(item as never),
    (l) => l.autoUpdate.option,
  ],
  [
    'boardDialog.footer.settledBadge',
    (t) => t.page.boardDialog.footer.settledBadge(item as never),
    (l) => l.mergeActionCell,
  ],
  [
    'boardDialog.footer.close',
    (t) => t.page.boardDialog.footer.close(item as never),
    (l) => l.closeActionCell,
  ],
  [
    'boardDialog.reopen.restore',
    (t) => t.page.boardDialog.reopen.restore(item as never),
    (l) => l.prRows.restoreReopened,
  ],
  [
    'reruns.markSent',
    (t) => t.page.reruns.markSent('k'),
    (l) => l.bulkActions.markSent,
  ],
  [
    'reruns.redraw syncs the checks',
    (t) => t.page.reruns.redraw('k'),
    (l) => l.pullChecks.syncRerun,
  ],
  [
    'reruns.redraw redraws the board',
    (t) => t.page.reruns.redraw('k'),
    (l) => l.renderPRBoard,
  ],
  [
    'reruns.dismissed',
    (t) => t.page.reruns.dismissed(),
    (l) => l.renderPRBoard,
  ],
];

test.each(reads)(
  '%s reads the page function when it runs',
  (_name, call, pick) => {
    const t = build();
    const old = pick(t.late) as ReturnType<typeof vi.fn>;
    const fresh = t.makeLate();
    t.swap(fresh as never);
    call(t);
    expect(pick(fresh)).toHaveBeenCalled();
    expect(old).not.toHaveBeenCalled();
  },
);

test('the page values passed through are the ones the callbacks call', () => {
  const t = build();
  const { now, page } = t;
  page.reruns.announce('m');
  page.following.announce('n');
  expect(now.feedback.announce).toHaveBeenCalledWith('m');
  expect(now.feedback.announce).toHaveBeenCalledWith('n');
  expect(page.header.isSettled(item as never)).toBe(true);
  expect(page.boardDialog.footer.isSettled(item as never)).toBe(true);
  expect(now.isSettled).toHaveBeenCalledTimes(2);
  expect(page.reruns.proactiveLock(item as never)).toBe('lock');
  expect(now.locks.proactiveActionLockReason).toHaveBeenCalledWith(item);
  expect(page.reruns.blockedLock(item as never)).toBe('rb');
});
