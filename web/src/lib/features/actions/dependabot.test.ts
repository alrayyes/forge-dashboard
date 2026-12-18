/// <reference types="bun" />
import { expect, test } from 'bun:test';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { createDependabot } from './dependabot.js';

const item = {
  forge: 'github',
  repo: 'o/r',
  number: 1,
  allowedActions: [{ action: 'bot_rebase' }, { action: 'bot_recreate' }],
} as unknown as PullRequestItem;

const dependabotWith = (states: Record<string, ActionState>) =>
  createDependabot({
    states,
    recreateState: {},
    proactiveLock: () => null,
    scope: () => '',
  } as unknown as Parameters<typeof createDependabot>[0]);

test('the row offers Rebase, with Recreate behind it', () => {
  const offer = dependabotWith({}).offer(item);
  expect(offer).toHaveProperty('kind', 'split');
  expect(offer).toHaveProperty('recreate.label', 'Dependabot: Recreate');
});

test('a command on its way leaves the row without a button', () => {
  const states = { 'github:o/r#1:rebase': { phase: 'queued' as const } };
  expect(dependabotWith(states).offer(item)).toBeNull();
});

test('the commands are offered for whoever the server lists them for', () => {
  const byPerson = { ...item, author: 'a-person' } as PullRequestItem;
  const offer = dependabotWith({}).offer(byPerson);
  expect(offer).toHaveProperty('kind', 'split');
  expect(offer).toHaveProperty('main.label', 'Dependabot: Rebase');
  expect(offer).toHaveProperty('recreate.label', 'Dependabot: Recreate');
});
