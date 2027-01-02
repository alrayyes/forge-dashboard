/// <reference types="bun" />
import { expect, test } from 'bun:test';
import type { LockInfo } from '#lib/data/lock-info.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { createRenovate } from './renovate.js';

const item = {
  forge: 'github',
  repo: 'o/r',
  number: 1,
  allowedActions: [{ action: 'bot_rebase' }],
} as unknown as PullRequestItem;

const renovateWith = (
  states: Record<string, ActionState>,
  lock: LockInfo | null = null,
) =>
  createRenovate({
    states,
    cancelStates: {},
    proactiveLock: () => lock,
  } as unknown as Parameters<typeof createRenovate>[0]);

test('the row offers the rebase', () => {
  expect(renovateWith({}).offer(item)).toHaveProperty(
    'label',
    'Renovate: Rebase',
  );
});

test('a locked offer carries the reason', () => {
  const states = {
    'github:o/r#1': { phase: 'locked' as const, reason: 'down' },
  };
  expect(renovateWith(states).offer(item)).toEqual({
    label: 'Renovate: Rebase',
    lock: 'down',
  });
});

test('a rebase on its way leaves the row without a button', () => {
  const states = { 'github:o/r#1': { phase: 'queued' as const } };
  expect(renovateWith(states).offer(item)).toBeNull();
});

test('another reason to wait locks the button', () => {
  const lock = { reason: 'busy' } as unknown as LockInfo;
  expect(renovateWith({}, lock).offer(item)).toEqual({
    label: 'Renovate: Rebase',
    lock: 'busy',
  });
});

test('a read-only forge leaves no button', () => {
  const lock = { reason: 'spent', code: 'rate_limited' };
  expect(renovateWith({}, lock).offer(item)).toBeNull();
});

test('the rebase is offered whoever authored the pull request', () => {
  const byPerson = { ...item, author: 'a-person' } as PullRequestItem;
  expect(renovateWith({}).offer(byPerson)).toHaveProperty(
    'label',
    'Renovate: Rebase',
  );
});
