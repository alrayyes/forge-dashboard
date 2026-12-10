import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { resetForgeCapabilities } from '#lib/forges.js';
import { teachShippedForges } from '#lib/forges-fixture.js';
import {
  armedSaysCiWait,
  autoMergeCiWaitIsStale,
  autoUpdateChip,
  ciWaitIsStale,
  conflictShown,
  earlierWhyId,
  holderNote,
  liveUpdateBranch,
  mergeWaitKind,
  relativeTime,
  snapshotWaitsOnCi,
  stoppedCiReason,
  unconfirmedConflict,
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
    expect(ago(2880)).toBe('2d ago');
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
