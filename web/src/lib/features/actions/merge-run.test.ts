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

  void merge(item, null);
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

  void merge(item, null);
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

  void merge(item, null);
  await promise;

  expect(calls).toEqual(['closed', 'Added to the merge queue.', 'refreshed']);
});

test('a queued merge in a run reports queued', async () => {
  const run = runFixture(() =>
    Response.json({ queued: true }, { status: 202 }),
  );

  expect(await run.merge(item, null, { head: 'seen' })).toEqual({
    kind: 'queued',
  });
});

// A group's run sends the head the dialog showed, and reads the answer (#6208).
function runFixture(answer: () => Response) {
  const bodies: { expectedHeadSha?: string }[] = [];
  const refused: string[] = [];
  globalThis.fetch = ((_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)));
    return Promise.resolve(answer());
  }) as typeof fetch;
  const merge = createMergeRun({
    states: {
      'github:o/r#1': { phase: 'confirming', headSha: 'armed' },
    } as Record<string, ActionState>,
    feedback: { start: () => {}, update: () => {} },
    refusal: (_item: unknown, err: Error) => refused.push(err.message),
    redraw: () => {},
    closeDialogOf: () => {},
    drop: () => {},
    refreshBoard: () => Promise.resolve(),
  } as unknown as Parameters<typeof createMergeRun>[0]);
  return { merge, bodies, refused };
}

test('a run sends the head it showed and reports the merge', async () => {
  const run = runFixture(() => new Response(null, { status: 204 }));

  const outcome = await run.merge(item, null, { head: 'seen' });

  expect(outcome).toEqual({ kind: 'merged' });
  expect(run.bodies[0]?.expectedHeadSha).toBe('seen');
});

test("a run's moved head is refused in the run's words", async () => {
  const run = runFixture(() =>
    Response.json({ code: 'head_moved', message: 'Moved.' }, { status: 409 }),
  );

  const outcome = await run.merge(item, null, { head: 'seen' });

  expect(outcome).toEqual({ kind: 'refused', code: 'head_moved' });
  expect(run.refused).toEqual([
    'Not merged: the branch changed since you looked (head moved). The rest of the run continued.',
  ]);
});

test('a rate limit reports when the forge resets', async () => {
  const run = runFixture(() =>
    Response.json(
      {
        code: 'rate_limited',
        message: 'Slow down.',
        resetsAt: '2026-12-26T12:00:00Z',
      },
      { status: 429 },
    ),
  );

  const outcome = await run.merge(item, null, { head: 'seen' });

  expect(outcome).toEqual({
    kind: 'refused',
    code: 'rate_limited',
    resetsAt: '2026-12-26T12:00:00Z',
  });
});

test('a pull request found already merged counts as merged', async () => {
  const run = runFixture(() =>
    Response.json(
      { code: 'already_merged', message: 'Done.' },
      { status: 409 },
    ),
  );

  expect(await run.merge(item, null, { head: 'seen' })).toEqual({
    kind: 'merged',
  });
});
