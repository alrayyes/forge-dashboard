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

test("a refused merge's Retry asks for the confirm step and sends nothing", async () => {
  const sent: string[] = [];
  globalThis.fetch = ((url: string) => {
    sent.push(url);
    return Promise.resolve(
      Response.json(
        { code: 'unknown', message: 'Bad Gateway' },
        { status: 502 },
      ),
    );
  }) as typeof fetch;
  let retry: (() => void) | undefined;
  const calls: string[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  const merge = createMergeRun({
    states: {} as Record<string, ActionState>,
    feedback: {
      start: (entry: { retry: () => void }) => {
        retry = entry.retry;
      },
      drop: () => calls.push('dropped'),
    },
    refusal: (_item: unknown, err: { status?: number; code?: string }) => {
      calls.push(`refused ${err.status} ${err.code}`);
      resolve();
    },
    rearm: () => calls.push('rearmed'),
    redraw: () => {},
  } as unknown as Parameters<typeof createMergeRun>[0]);

  merge(item, null);
  await promise;
  retry?.();

  expect(calls).toEqual(['refused 502 unknown', 'dropped', 'rearmed']);
  expect(sent).toHaveLength(1);
});

test('a queued merge says so and keeps the row on the board', async () => {
  globalThis.fetch = (() =>
    Promise.resolve(
      Response.json({ queued: true }, { status: 202 }),
    )) as unknown as typeof fetch;
  const calls: string[] = [];
  const { promise, resolve } = Promise.withResolvers<void>();
  const merge = createMergeRun({
    states: {} as Record<string, ActionState>,
    feedback: {
      start: () => {},
      update: (_key: string, entry: { message: string }) =>
        calls.push(entry.message),
    },
    redraw: () => {},
    closeDialogOf: () => calls.push('closed'),
    drop: () => calls.push('dropped'),
    refreshBoard: () => {
      calls.push('refreshed');
      resolve();
      return Promise.resolve();
    },
  } as unknown as Parameters<typeof createMergeRun>[0]);

  merge(item, null);
  await promise;

  expect(calls).toEqual(['closed', 'Added to the merge queue.', 'refreshed']);
});
