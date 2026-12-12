/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createActionLocks } from './action-locks';

function locksWith(
  over: Partial<Parameters<typeof createActionLocks>[0]> = {},
) {
  return createActionLocks({
    idScope: () => '',
    updatingLock: () => null,
    forges: () => [],
    failureShown: () => false,
    refresh: () => Promise.resolve(),
    showError: () => {},
    ...over,
  });
}

describe('the action state maps', () => {
  test('a snapshot frees a lock in every map handed out', () => {
    const locks = locksWith();
    const merge = locks.lockableMap();
    const close = locks.lockableMap();
    merge.a = { phase: 'locked', code: 'stacked' };
    close.a = { phase: 'locked', code: 'stacked' };
    close.b = { phase: 'queued' };
    locks.clearStaleLocksOnSnapshot();
    expect(merge).toEqual({});
    expect(Object.keys(close)).toEqual(['b']);
  });

  test('a permission lock stands while its failure line is shown', () => {
    const shown = new Set(['merge:a']);
    const locks = locksWith({ failureShown: (key) => shown.has(key ?? '') });
    const merge = locks.lockableMap();
    merge.a = { phase: 'locked', code: 'permission', fkey: 'merge:a' };
    locks.clearStaleLocksOnSnapshot();
    expect(Object.keys(merge)).toEqual(['a']);
    expect(locks.releaseDismissedPermissionLocks()).toBe(false);
    shown.clear();
    expect(locks.releaseDismissedPermissionLocks()).toBe(true);
    expect(merge).toEqual({});
  });
});

describe('the reason known before a click', () => {
  test('is the dashboard updating, ahead of anything a forge says', () => {
    const updating = { reason: 'Updating' };
    const locks = locksWith({ updatingLock: () => updating });
    expect(locks.proactiveActionLockReason({ forge: 'x' })).toBe(updating);
  });
});
