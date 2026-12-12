/// <reference types="bun" />
import { afterEach, expect, test } from 'bun:test';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { createMergeRun } from './merge-run.js';

const item = {
  forge: 'github',
  repo: 'o/r',
  number: 1,
} as unknown as PullRequestItem;
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('a merge found done after a network failure draws the board before saying so', async () => {
  globalThis.fetch = ((url: string) =>
    url === '/refresh'
      ? Promise.resolve(Response.json({ pullRequests: [] }))
      : Promise.reject(new TypeError('offline'))) as typeof fetch;
  const order: string[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  const merge = createMergeRun({
    states: {} as Record<string, ActionState>,
    feedback: {
      start: () => {},
      update: () => {
        order.push('said');
        resolve();
      },
    },
    redraw: () => {},
    closeDialogOf: () => order.push('closed'),
    refreshUrl: () => '/refresh',
    applySnapshot: () => order.push('drawn'),
  } as unknown as Parameters<typeof createMergeRun>[0]);

  merge(item, null);
  await promise;
  await Bun.sleep(0);

  expect(order).toEqual(['closed', 'drawn', 'said']);
});
