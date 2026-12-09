import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import type { ActionRequestError } from '#lib/action-error.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import { createAutoMergeRequests } from './auto-merge-requests.js';
import * as requests from './requests.js';

const item = {
  forge: 'f',
  repo: 'o/n',
  number: 7,
} as unknown as PullRequestItem;
const KEY = 'f:o/n#7';

afterEach(() => mock.restore());

function setUp() {
  const enabling: Record<string, ActionState> = {};
  const cancelling: Record<string, ActionState> = {};
  const page = {
    enabling,
    cancelling,
    feedback: { start: mock(() => {}), update: mock(() => {}) },
    accept: mock(() => {}),
    refusal: mock(() => {}),
    redraw: mock(() => {}),
    refreshSnapshot: mock(async () => null),
    applySnapshot: mock(() => {}),
    keepCancelFocus: mock((_key: string, draw: () => void) => draw()),
    rowButton: mock(() => undefined),
  };
  const requestsFor = createAutoMergeRequests(
    page as unknown as Parameters<typeof createAutoMergeRequests>[0],
  );
  return { page, enabling, cancelling, requestsFor };
}

test('an accepted enable clears its state and draws the choice', async () => {
  const post = spyOn(requests, 'postPullAction').mockResolvedValue(
    new Response(null, { status: 204 }),
  );
  const { page, enabling, requestsFor } = setUp();
  requestsFor.enable(item);
  expect(enabling[KEY]).toEqual({ phase: 'enabling' });
  expect(post.mock.calls[0]?.[0]).toBe('/api/v1/pull-requests/auto-merge');
  await Promise.resolve();
  await Promise.resolve();
  expect(enabling[KEY]).toBeUndefined();
  expect(page.accept).toHaveBeenCalledWith(item, true, expect.any(Response));
});

test('an accepted cancel clears its state and draws the choice', async () => {
  spyOn(requests, 'postPullAction').mockResolvedValue(
    new Response(null, { status: 204 }),
  );
  const { page, cancelling, requestsFor } = setUp();
  requestsFor.cancel(item);
  expect(cancelling[KEY]).toEqual({ phase: 'requesting' });
  await Promise.resolve();
  await Promise.resolve();
  expect(cancelling[KEY]).toBeUndefined();
  expect(page.accept).toHaveBeenCalledWith(item, false, expect.any(Response));
});

test('a refused enable goes to the page to show', async () => {
  const err = { status: 422 } as unknown as ActionRequestError;
  spyOn(requests, 'postPullAction').mockRejectedValue(err);
  const { page, requestsFor } = setUp();
  requestsFor.enable(item);
  await new Promise((r) => setTimeout(r, 0));
  expect(page.refusal).toHaveBeenCalled();
});
