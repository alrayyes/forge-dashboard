/// <reference types="bun" />
import { expect, test } from 'bun:test';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { createUpdateBranch } from './update-branch.js';

const item = {
  forge: 'github',
  repo: 'o/r',
  number: 1,
  allowedActions: [{ action: 'update_branch' }],
} as unknown as PullRequestItem;

const updateWith = (states: Record<string, ActionState>) =>
  createUpdateBranch({
    states,
    proactiveLock: () => null,
  } as unknown as Parameters<typeof createUpdateBranch>[0]);

test('Update branch is offered where the server lists it', () => {
  const update = updateWith({});
  expect(update.offer(item)).toHaveProperty('kind', 'open');
  expect(update.offer({ ...item, allowedActions: [] })).toBeNull();
});

test('a request on its way leaves the row without a button', () => {
  const update = updateWith({ 'github:o/r#1': { phase: 'queued' } });
  expect(update.rowOffer(item)).toBeNull();
});
