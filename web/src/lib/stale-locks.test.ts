/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { clearStaleLocks } from './stale-locks';

// A snapshot re-derives a lock from what the server says now, so a lock left
// over from an earlier answer is dropped. Enable auto-merge on a stacked pull
// request locks with `stacked`; once the parent merges, the next snapshot has
// to free it with no reload.
type S = Record<string, { phase: string; code?: string }>;

describe('clearStaleLocks', () => {
  test('drops a locked entry in every map it is given', () => {
    const merge: S = { a: { phase: 'locked', code: 'stacked' } };
    const autoMerge: S = { a: { phase: 'locked', code: 'stacked' } };
    clearStaleLocks([merge, autoMerge], () => false);
    expect(merge).toEqual({});
    expect(autoMerge).toEqual({});
  });

  test('leaves an in-flight phase alone', () => {
    const autoMerge = { a: { phase: 'enabling' }, b: { phase: 'queued' } };
    clearStaleLocks([autoMerge], () => false);
    expect(Object.keys(autoMerge)).toEqual(['a', 'b']);
  });

  test('keeps a lock the caller says still stands', () => {
    const state = {
      a: { phase: 'locked', code: 'permission' },
      b: { phase: 'locked', code: 'stacked' },
    };
    clearStaleLocks([state], (e) => e.code === 'permission');
    expect(Object.keys(state)).toEqual(['a']);
  });
});

// The snapshot clear, the permission-lock release and the rate-limit reset all
// walk the maps `locks.lockableMap()` handed out. A new action state map has to
// come from there, or its lock outlives the data that caused it.
describe('the action state maps the page makes', () => {
  // Dashboard.svelte and the wiring modules moved out of it (#6994).
  const source = ['./Dashboard.svelte', './features/actions/merge-close.ts']
    .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
    .join('\n');

  test('are all handed out by the locks, bar those that never lock', () => {
    const byHand = [
      ...source.matchAll(/const (\w+): Record<string, ActionState> = \{\};/g),
    ].map((m) => m[1]);
    // These two only ever hold 'requesting' or 'confirming'.
    expect(byHand.sort()).toEqual(['cancelAutoMergeState', 'recreateState']);
  });
});
