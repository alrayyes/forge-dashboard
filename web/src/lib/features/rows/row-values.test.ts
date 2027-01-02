import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import {
  armedSaysCiWait,
  autoMergeCiWaitIsStale,
  autoUpdateBesideMerge,
  autoUpdateChip,
  autoUpdateHasRoom,
  ciWaitIsStale,
  conflictChipText,
  conflictShown,
  conflictWarnsAlone,
  earlierWhyId,
  holderNote,
  linkOutOf,
  liveUpdateBranch,
  mergePhaseReaders,
  mergeWaitKind,
  openOnForge,
  rebaseBesideMergeWanted,
  relativeTime,
  rerunOnRow,
  resolveOnForge,
  rowPrimaryAction,
  snapshotWaitsOnCi,
  stoppedCiReason,
  unconfirmedConflict,
  updateBranchBesidePrimary,
  updateBranchFits,
  updateBranchUsable,
  withoutAutoUpdateChip,
} from './row-values.js';

const pr = (over: Record<string, unknown>) =>
  ({
    forge: 'forgejo',
    repo: 'o/r',
    number: 1,
    ...over,
  }) as unknown as PullRequestItem;

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

describe('what a row reads from a pull request', () => {
  test('its age in minutes, hours or days', () => {
    const ago = (mins: number) =>
      relativeTime(new Date(Date.now() - mins * 60_000).toISOString());
    expect(ago(0)).toBe('just now');
    expect(ago(5)).toBe('5m ago');
    expect(ago(180)).toBe('3h ago');
    expect(ago(47 * 60)).toBe('47h ago');
    expect(ago(2880)).toBe('2d ago');
  });

  test('its date once it is more than 30 days old', () => {
    expect(relativeTime('2023-11-08T12:00:00Z')).toBe('8 Nov 2023');
  });

  test('a confirmed conflict hands its words to the chip as hidden text', () => {
    const status = {
      code: 'conflict',
      message: 'Merge conflict',
      next: 'Resolve it on the forge to unlock Merge.',
    };
    const known = pr({ mergeStatus: 'conflicting', status });
    expect(conflictChipText(known, 'why')).toEqual({
      text: 'Merge conflict. Resolve it on the forge to unlock Merge.',
      id: 'why',
    });
    const doubted = pr({
      mergeStatus: 'conflicting',
      conflictConfirmed: false,
      status,
    });
    expect(conflictChipText(doubted, 'why')).toBeUndefined();
    expect(conflictChipText(pr({ status }), 'why')).toBeUndefined();
  });

  test('a conflict is shown unless the forge flag was never confirmed', () => {
    const doubted = pr({
      mergeStatus: 'conflicting',
      conflictConfirmed: false,
    });
    const known = pr({ mergeStatus: 'conflicting' });
    expect([conflictShown(known), unconfirmedConflict(known)]).toEqual([
      true,
      false,
    ]);
    expect([conflictShown(doubted), unconfirmedConflict(doubted)]).toEqual([
      false,
      true,
    ]);
    expect(conflictShown(pr({ mergeStatus: 'clean' }))).toBe(false);
  });

  test('the id of the earlier data reason', () => {
    expect(earlierWhyId(pr({}))).toBe('earlier-why-forgejo-o-r-1');
  });

  test('Update branch is live only when listed and not blocked', () => {
    const listed = (blocked?: object) =>
      pr({ allowedActions: [{ action: 'update_branch', blocked }] });
    expect(liveUpdateBranch(listed())).toBe(true);
    expect(liveUpdateBranch(listed({ code: 'x' }))).toBe(false);
    expect(liveUpdateBranch(pr({}))).toBe(false);
  });

  test('who holds the auto-merge', () => {
    expect(holderNote(pr({ autoMergeHeldBy: 'dashboard' }))).toBe(
      'Managed by Forge Dashboard',
    );
    expect(holderNote(pr({ autoMergeHeldBy: 'forge' }))).toStartWith(
      'Scheduled on ',
    );
    expect(holderNote(pr({}))).toBeUndefined();
  });

  test("a chip only for a pull request's own update choice", () => {
    expect(
      autoUpdateChip(
        pr({ autoUpdate: { source: 'pullRequest', enabled: true } }),
      ),
    ).toEqual({
      name: 'auto-update',
      icon: 'auto-update',
      label: 'Auto-update on',
    });
    expect(autoUpdateChip(pr({ autoUpdate: { source: 'repo' } }))).toBeNull();
  });

  test('Auto-update is drawn only where nothing follows it', () => {
    const room = (over: Record<string, unknown> = {}) =>
      autoUpdateHasRoom({
        autoMerge: {},
        conflictAlone: false,
        following: [null, null, null],
        ...over,
      });
    expect(room()).toBe(true);
    expect(room({ autoMerge: null })).toBe(false);
    expect(room({ conflictAlone: true })).toBe(false);
    // A Merge beside the Cancel switch (the forge has not merged yet), a
    // Renovate or Dependabot rebase, Update branch, Close or a built action.
    expect(room({ following: [{ name: 'merge' }, null] })).toBe(false);
    expect(room({ following: [null, { name: 'rebase' }] })).toBe(false);
    expect(room({ following: [[{}], null] })).toBe(false);
  });

  test('a running row with a live Merge draws Auto-update left of it (#7714)', () => {
    const solid = { kind: 'button' };
    const beside = (over: Record<string, unknown> = {}) =>
      autoUpdateBesideMerge({
        autoMerge: null,
        merge: solid,
        running: true,
        conflictAlone: false,
        following: [null, null, null],
        ...over,
      });
    expect(beside()).toBe(true);
    // Only a running row: a passed row's Merge stays alone.
    expect(beside({ running: false })).toBe(false);
    // Auto-merge in the left slot keeps it, and the three do not fit.
    expect(beside({ autoMerge: {} })).toBe(false);
    // Open threads widen the comments pill past the 768px cell.
    expect(beside({ openThreads: true })).toBe(false);
    // Needs a live, solid Merge: a locked one has Auto-merge's place.
    expect(beside({ merge: null })).toBe(false);
    expect(beside({ conflictAlone: true })).toBe(false);
    // A rebase, Close or any other control beside Merge takes the slot.
    expect(beside({ following: [null, { name: 'rebase' }] })).toBe(false);
    expect(beside({ following: [[{}], null] })).toBe(false);
  });

  test('the chip goes where the row draws the Auto-update switch', () => {
    const own = pr({ autoUpdate: { source: 'pullRequest', enabled: true } });
    const chips = [
      { name: 'draft', icon: 'draft', label: 'Draft' } as const,
      autoUpdateChip(own),
    ].filter((c) => c !== null);
    expect(withoutAutoUpdateChip(chips, true).map((c) => c.name)).toEqual([
      'draft',
    ]);
    expect(withoutAutoUpdateChip(chips, false).map((c) => c.name)).toEqual([
      'draft',
      'auto-update',
    ]);
  });

  test('why Merge is blocked on a stopped auto-merge with failing checks', () => {
    const row = (state: string, code: string) =>
      pr({
        autoMerge: { state },
        allowedActions: [
          { action: 'merge', blocked: { code, message: 'Checks failed' } },
        ],
      });
    expect(stoppedCiReason(row('stopped', 'checks_failing'))).toBe(
      'Checks failed',
    );
    expect(stoppedCiReason(row('waiting', 'checks_failing'))).toBeNull();
    expect(stoppedCiReason(row('stopped', 'conflict'))).toBeNull();
  });

  test('a conflict check is no wait on CI', () => {
    const status = { code: 'checks_pending' };
    expect(snapshotWaitsOnCi(pr({ status }))).toBe(true);
    expect(snapshotWaitsOnCi(pr({ status, mergeStatus: 'checking' }))).toBe(
      false,
    );
    expect(snapshotWaitsOnCi(pr({}))).toBe(false);
  });
});

describe('a wait on CI the pill has already left behind', () => {
  const waiting = pr({
    status: { code: 'checks_pending' },
    ci: 'pending',
    autoMerge: { state: 'waiting', code: 'checks_pending' },
  });

  test('the snapshot wait is stale only once the pill says the checks are over', () => {
    expect(ciWaitIsStale(waiting, true)).toBe(true);
    expect(ciWaitIsStale(waiting, false)).toBe(false);
    expect(ciWaitIsStale(pr({}), true)).toBe(false);
  });

  test('an armed wait is stale only when the snapshot read CI as pending', () => {
    expect(autoMergeCiWaitIsStale(waiting, true)).toBe(true);
    expect(autoMergeCiWaitIsStale(waiting, false)).toBe(false);
    expect(
      autoMergeCiWaitIsStale(pr({ ...waiting, ci: 'cancelled' }), true),
    ).toBe(false);
    const other = pr({
      autoMerge: { state: 'waiting', code: 'draft' },
      ci: 'pending',
    });
    expect(autoMergeCiWaitIsStale(other, true)).toBe(false);
  });

  test('the row stays quiet about an armed wait on CI unless settled or stale', () => {
    expect(armedSaysCiWait(waiting, { ciDone: false, settled: false })).toBe(
      true,
    );
    expect(armedSaysCiWait(waiting, { ciDone: true, settled: false })).toBe(
      false,
    );
    expect(armedSaysCiWait(waiting, { ciDone: false, settled: true })).toBe(
      false,
    );
    const stopped = pr({
      autoMerge: { state: 'stopped', code: 'checks_pending' },
    });
    expect(armedSaysCiWait(stopped, { ciDone: false, settled: false })).toBe(
      false,
    );
    const draft = pr({ autoMerge: { state: 'waiting', code: 'draft' } });
    expect(armedSaysCiWait(draft, { ciDone: false, settled: false })).toBe(
      false,
    );
  });
});

describe('the wait Merge is blocked on', () => {
  const blocked = (code: string, over: Record<string, unknown> = {}) =>
    pr({
      allowedActions: [{ action: 'merge', blocked: { code } }],
      ...over,
    });

  test('a status the forge has not reported is its own wait', () => {
    expect(mergeWaitKind(blocked('status_unknown'), false)).toBe(
      'status-unknown',
    );
  });

  test('pending checks are a wait on CI, or on the conflict check', () => {
    const ci = blocked('checks_pending');
    expect(mergeWaitKind(ci, false)).toBe('ci');
    expect(
      mergeWaitKind(
        blocked('checks_pending', { mergeStatus: 'checking' }),
        false,
      ),
    ).toBe('conflict-check');
  });

  test('an unknown status is a wait whatever the pill says', () => {
    expect(mergeWaitKind(blocked('status_unknown'), true)).toBe(
      'status-unknown',
    );
  });

  test('the conflict check is a wait the pill cannot end', () => {
    expect(
      mergeWaitKind(
        blocked('checks_pending', { mergeStatus: 'checking' }),
        true,
      ),
    ).toBe('conflict-check');
  });

  test('a wait the pill has moved past is none', () => {
    const stale = blocked('checks_pending', {
      status: { code: 'checks_pending' },
    });
    expect(mergeWaitKind(stale, true)).toBeNull();
    expect(mergeWaitKind(stale, false)).toBe('ci');
  });

  test('any other block, or none, is no wait', () => {
    expect(mergeWaitKind(blocked('conflict'), false)).toBeNull();
    expect(mergeWaitKind(pr({}), false)).toBeNull();
  });
});

describe('where a row puts Update branch beside a conflict', () => {
  const act = (action: string, primary = false) => ({
    action,
    ...(primary ? { primary: true } : {}),
  });
  const conflicting = (actions: unknown[], over = {}) =>
    pr({ mergeStatus: 'conflicting', allowedActions: actions, ...over });

  test('a merge is busy while it confirms or runs', () => {
    const at = (phase?: string) =>
      mergePhaseReaders({ 'forgejo:o/r#1': { phase } }).mergeBusy(
        pr({ forge: 'forgejo', repo: 'o/r', number: 1 }),
      );
    expect(at('confirming')).toBe(true);
    expect(at('merging')).toBe(true);
    expect(at('locked')).toBe(false);
    expect(at(undefined)).toBe(false);
  });

  test('a conflict warns alone over Merge, Update branch or no button', () => {
    for (const primary of [act('merge', true), act('update_branch', true)]) {
      expect(conflictWarnsAlone(conflicting([primary]), false)).toBe(true);
    }
    expect(conflictWarnsAlone(conflicting([]), false)).toBe(true);
  });

  test('a Close keeps its place beside the conflict', () => {
    expect(conflictWarnsAlone(conflicting([act('close', true)]), false)).toBe(
      false,
    );
  });

  test('a pending rebase keeps its cancel beside the conflict', () => {
    const cancel = conflicting([act('cancel_bot_rebase'), act('merge', true)]);
    expect(conflictWarnsAlone(cancel, false)).toBe(false);
  });

  test('a busy Merge keeps its place beside the conflict', () => {
    expect(conflictWarnsAlone(conflicting([act('merge', true)]), true)).toBe(
      false,
    );
  });

  test('a person-authored conflict is resolved on the forge (#5886)', () => {
    expect(resolveOnForge(conflicting([act('merge', true)]), false)).toBe(true);
    expect(resolveOnForge(conflicting([]), false)).toBe(true);
  });

  test('no Resolve link where the warning does not stand alone', () => {
    expect(resolveOnForge(conflicting([act('close', true)]), false)).toBe(
      false,
    );
    expect(resolveOnForge(conflicting([act('merge', true)]), true)).toBe(false);
    expect(resolveOnForge(pr({ mergeStatus: 'clean' }), false)).toBe(false);
    const doubted = conflicting([], { conflictConfirmed: false });
    expect(resolveOnForge(doubted, false)).toBe(false);
  });

  test('a bot conflict stays warning only (open owner question)', () => {
    for (const bot of ['dependabot_rebase', 'renovate_rebase']) {
      expect(resolveOnForge(conflicting([act(bot)]), false)).toBe(false);
    }
  });

  test('no conflict shown, nothing to warn alone', () => {
    expect(conflictWarnsAlone(pr({ mergeStatus: 'clean' }), false)).toBe(false);
    const doubted = conflicting([], { conflictConfirmed: false });
    expect(conflictWarnsAlone(doubted, false)).toBe(false);
  });

  const behind = (actions: unknown[], over = {}) =>
    pr({ behind: true, allowedActions: actions, ...over });

  test('Update branch is usable on a behind pull request that lists it', () => {
    expect(updateBranchUsable(behind([act('update_branch')]), false)).toBe(
      true,
    );
  });

  test('Update branch is not usable when not behind, unlisted, in conflict or busy', () => {
    expect(
      updateBranchUsable(pr({ allowedActions: [act('update_branch')] }), false),
    ).toBe(false);
    expect(updateBranchUsable(behind([]), false)).toBe(false);
    expect(
      updateBranchUsable(
        behind([act('update_branch')], { mergeStatus: 'conflicting' }),
        false,
      ),
    ).toBe(false);
    expect(updateBranchUsable(behind([act('update_branch')]), true)).toBe(
      false,
    );
  });

  test('beside the primary only when the primary is something else', () => {
    expect(
      updateBranchBesidePrimary(
        behind([act('merge', true), act('update_branch')]),
        false,
      ),
    ).toBe(true);
    expect(
      updateBranchBesidePrimary(behind([act('update_branch', true)]), false),
    ).toBe(false);
    expect(
      updateBranchBesidePrimary(
        behind([act('merge', true), act('update_branch')]),
        true,
      ),
    ).toBe(false);
  });
});

describe('the rebase beside Merge', () => {
  const act = (action: string, primary = false) => ({
    action,
    ...(primary ? { primary: true } : {}),
  });
  const idle = { mergeBusy: false, settled: false };
  const bot = (over = {}) =>
    pr({ behind: true, allowedActions: [act('merge', true)], ...over });

  test('a row is settled once merged or closed', () => {
    const at = (phase?: string) =>
      mergePhaseReaders({ 'forgejo:o/r#1': { phase } }).isSettled(
        pr({ forge: 'forgejo', repo: 'o/r', number: 1 }),
      );
    expect(at('merged')).toBe(true);
    expect(at('closed')).toBe(true);
    expect(at('merging')).toBe(false);
    expect(at(undefined)).toBe(false);
  });

  test('a pull request with no merge state is neither busy nor settled', () => {
    const readers = mergePhaseReaders({});
    const item = pr({ forge: 'forgejo', repo: 'o/r', number: 1 });
    expect(readers.mergeBusy(item)).toBe(false);
    expect(readers.isSettled(item)).toBe(false);
  });

  test('the readers see a state added after they were made', () => {
    const states: Record<string, { phase?: string }> = {};
    const readers = mergePhaseReaders(states);
    const item = pr({ forge: 'forgejo', repo: 'o/r', number: 1 });
    states['forgejo:o/r#1'] = { phase: 'merged' };
    expect(readers.isSettled(item)).toBe(true);
  });

  test('wanted on a behind pull request whose primary is Merge', () => {
    expect(rebaseBesideMergeWanted(bot(), idle)).toBe(true);
  });

  test('not wanted when the pull request is not behind', () => {
    expect(rebaseBesideMergeWanted(bot({ behind: false }), idle)).toBe(false);
  });

  test('not wanted when the primary is something else or none', () => {
    const other = bot({ allowedActions: [act('update_branch', true)] });
    expect(rebaseBesideMergeWanted(other, idle)).toBe(false);
    expect(rebaseBesideMergeWanted(bot({ allowedActions: [] }), idle)).toBe(
      false,
    );
  });

  test('not wanted while Merge is confirming or running', () => {
    expect(
      rebaseBesideMergeWanted(bot(), { mergeBusy: true, settled: false }),
    ).toBe(false);
  });

  test('not wanted on a merged or closed row', () => {
    expect(
      rebaseBesideMergeWanted(bot(), { mergeBusy: false, settled: true }),
    ).toBe(false);
  });
});

describe('the primary action a row draws a button for', () => {
  const act = (action: string, primary = false) => ({
    action,
    ...(primary ? { primary: true } : {}),
  });
  const withActions = (actions: unknown[]) => pr({ allowedActions: actions });

  test('Rerun failed is not a row button, so it counts as no primary', () => {
    const failing = withActions([
      act('rerun_checks', true),
      act('cancel_bot_rebase'),
    ]);
    expect(rowPrimaryAction(failing)).toBeUndefined();
    expect(rowPrimaryAction(withActions([act('rerun_checks', true)]))).toBe(
      undefined,
    );
  });

  test('every other primary is kept', () => {
    for (const name of ['merge', 'update_branch', 'close']) {
      expect(rowPrimaryAction(withActions([act(name, true)]))).toBe(name);
    }
  });

  test("a primary bot rebase takes the page's name for it", () => {
    expect(rowPrimaryAction(withActions([act('bot_rebase', true)]))).toBe(
      'renovate_rebase',
    );
  });

  test('no primary stays no primary', () => {
    expect(rowPrimaryAction(withActions([act('merge')]))).toBeUndefined();
    expect(rowPrimaryAction(pr({}))).toBeUndefined();
  });
});

describe('openOnForge', () => {
  const act = (action: string, primary = false) => ({
    action,
    ...(primary ? { primary: true } : {}),
  });
  const stopped = (over: Record<string, unknown> = {}) =>
    pr({
      autoMerge: { state: 'stopped', code: 'merge_refused' },
      allowedActions: [],
      ...over,
    });

  test('a stopped auto-merge opens the pull request on the forge', () => {
    expect(openOnForge(stopped(), false)).toBe(true);
  });

  test('a failing check or a conflict is not a stop to open', () => {
    const code = (c: string) =>
      stopped({ autoMerge: { state: 'stopped', code: c } });
    expect(openOnForge(code('checks_failing'), false)).toBe(false);
    expect(openOnForge(code('conflict'), false)).toBe(false);
  });

  test('an empty pull request keeps its Close, not an Open', () => {
    expect(openOnForge(stopped({ empty: true }), false)).toBe(false);
    expect(
      openOnForge(stopped({ allowedActions: [act('close', true)] }), false),
    ).toBe(false);
  });

  // The row's primary action is drawn as its one solid (#7727), so Open
  // would be a second one.
  test('a primary server action keeps the one solid, so there is no Open', () => {
    expect(
      openOnForge(
        stopped({ allowedActions: [act('update_branch', true)] }),
        false,
      ),
    ).toBe(false);
  });

  test("a Dependabot rebase as the row's primary leaves no Open", () => {
    expect(
      openOnForge(
        stopped({ allowedActions: [act('dependabot_rebase', true)] }),
        false,
      ),
    ).toBe(false);
  });

  test('an action that is not the primary leaves Open drawn', () => {
    expect(
      openOnForge(stopped({ allowedActions: [act('update_branch')] }), false),
    ).toBe(true);
  });

  test('a drawn Rerun failed is the one solid, so Open yields to it', () => {
    const failing = stopped({ allowedActions: [act('rerun_checks', true)] });
    expect(openOnForge(failing, false, true)).toBe(false);
  });

  // An armed or rate limited row draws no Rerun failed, so Open stays.
  test('a Rerun failed the row does not draw leaves Open', () => {
    const failing = stopped({ allowedActions: [act('rerun_checks', true)] });
    expect(openOnForge(failing, false, false)).toBe(true);
    expect(linkOutOf(failing, false, true, false).open).toBe(true);
    expect(linkOutOf(failing, false, false, false, true).open).toBe(false);
  });

  test('a busy merge, or a row that is not stopped, has none', () => {
    expect(openOnForge(stopped(), true)).toBe(false);
    expect(openOnForge(pr({ autoMerge: { state: 'waiting' } }), false)).toBe(
      false,
    );
  });
});

describe('linkOutOf (the row wiring)', () => {
  const stopped = pr({
    autoMerge: { state: 'stopped', code: 'merge_refused' },
    allowedActions: [],
  });

  test('a stopped, armed row asks for Open and not Resolve', () => {
    expect(linkOutOf(stopped, false, true, false)).toEqual({
      resolve: false,
      open: true,
    });
  });

  test('a row dropped from the merge queue asks for Open', () => {
    const row = pr({
      mergeQueuePlace: { state: 'dropped' },
      allowedActions: [],
    });
    expect(linkOutOf(row, false, false, false).open).toBe(true);
  });

  test('a settled row asks for neither', () => {
    expect(linkOutOf(stopped, true, true, false)).toEqual({
      resolve: false,
      open: false,
    });
  });

  test('a conflict row asks for Resolve and not Open', () => {
    const conflict = pr({ mergeStatus: 'conflicting', allowedActions: [] });
    expect(linkOutOf(conflict, false, false, false)).toEqual({
      resolve: true,
      open: false,
    });
  });

  test('a stopped row whose forge has not merged keeps its Merge, not an Open', () => {
    // Merge is the primary, drawn as the row's one solid (#7727).
    const notMerged = pr({
      autoMerge: { state: 'stopped', code: 'forge_has_not_merged' },
      allowedActions: [{ action: 'merge', primary: true }],
    });
    expect(linkOutOf(notMerged, false, true, false).open).toBe(false);
  });
});

test('Rerun failed is the row button unless a bot rebase keeps the place', () => {
  const rerun = { action: 'rerun_checks', primary: true };
  const on = (...actions: object[]) =>
    rerunOnRow({ allowedActions: actions } as unknown as PullRequestItem);
  expect(on(rerun)).toBe(true);
  expect(on({ action: 'rerun_checks' })).toBe(false);
  expect(on(rerun, { action: 'cancel_renovate_rebase' })).toBe(false);
  expect(on(rerun, { action: 'dependabot_rebase', blocked: {} })).toBe(false);
  expect(on(rerun, { action: 'dependabot_rebase' })).toBe(true);
});

describe('updateBranchFits (#8472)', () => {
  test.each([
    ['alone', []],
    ['beside one control', [{}]],
    ['beside one, the empty places ignored', [null, {}, undefined, false]],
  ])('%s', (_, others) => {
    expect(updateBranchFits(others)).toBe(true);
  });

  test('a row with two controls has no place left', () => {
    expect(updateBranchFits([{}, null, {}])).toBe(false);
  });
});
