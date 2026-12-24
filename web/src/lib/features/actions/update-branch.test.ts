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
    heldForReset: () => false,
  } as unknown as Parameters<typeof createUpdateBranch>[0]);

test('Update branch is offered where the server lists it', () => {
  const update = updateWith({});
  expect(update.rowOffer(item)).toHaveProperty('kind', 'open');
  expect(update.rowOffer({ ...item, allowedActions: [] })).toBeNull();
});

test('a request on its way leaves the row without a button', () => {
  const update = updateWith({ 'github:o/r#1': { phase: 'queued' } });
  expect(update.rowOffer(item)).toBeNull();
});

test('a behind pull request the server lists no Update branch for has none', () => {
  const update = updateWith({});
  expect(
    update.rowOffer({
      ...item,
      behind: true,
      allowedActions: [],
    } as PullRequestItem),
  ).toBeNull();
});

test('Update branch is offered when listed, though the pull request is not behind', () => {
  const listed = { ...item, behind: false } as PullRequestItem;
  expect(updateWith({}).rowOffer(listed)).toHaveProperty('kind', 'open');
});

test("a blocked Update branch is locked with the server's reason", () => {
  const blocked = {
    ...item,
    behind: true,
    allowedActions: [
      {
        action: 'update_branch',
        blocked: { code: 'conflict', message: 'Server conflict words' },
      },
    ],
  } as unknown as PullRequestItem;
  const update = createUpdateBranch({
    states: {},
    proactiveLock: () => null,
    conflictReason: () => undefined,
    heldForReset: () => false,
  } as unknown as Parameters<typeof createUpdateBranch>[0]);
  expect(update.rowOffer(blocked)).toMatchObject({
    kind: 'locked',
    reason: 'Server conflict words',
  });
});

test('an action queued for the reset leaves no Update branch, in the row or the pop-up (#8472)', () => {
  const update = createUpdateBranch({
    states: {},
    proactiveLock: () => null,
    heldForReset: () => true,
  } as unknown as Parameters<typeof createUpdateBranch>[0]);
  expect(update.rowOffer(item)).toBeNull();
  expect(update.cell(item)).toBeNull();
});

test('a stopped auto-merge keeps its Update branch with an action queued', () => {
  const update = createUpdateBranch({
    states: {},
    proactiveLock: () => null,
    heldForReset: () => true,
  } as unknown as Parameters<typeof createUpdateBranch>[0]);
  const stopped = {
    ...item,
    autoMergeEnabled: true,
    autoMerge: { state: 'stopped', code: 'merge_refused', message: 'No.' },
  } as unknown as PullRequestItem;
  expect(update.rowOffer(stopped)).toHaveProperty('kind', 'open');
});
