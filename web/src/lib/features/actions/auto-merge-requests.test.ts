import { afterEach, expect, mock, spyOn, test } from 'bun:test';
import {
  type ActionRequestError,
  interpretActionFailure,
} from '#lib/action-error.js';
import type {
  ActionState,
  DashboardSnapshot,
  PullRequestItem,
} from '#lib/data/wire.js';
import { createAutoMergeRequests } from './auto-merge-requests.js';
import * as requests from './requests.js';
import { AUTO_MERGE_BUSY, AUTO_MERGE_RETRYABLE } from './row-state.js';

const item = {
  forge: 'f',
  repo: 'o/n',
  number: 7,
} as unknown as PullRequestItem;
const KEY = 'f:o/n#7';

afterEach(() => mock.restore());

const heldItem = {
  ...item,
  autoMergeManager: 'dashboard',
  autoMergeHeldBy: 'forge',
} as unknown as PullRequestItem;

function snapshotWith(autoMergeEnabled: boolean | null) {
  return {
    pullRequests: [{ ...item, autoMergeEnabled }],
  } as unknown as DashboardSnapshot;
}

function setUp(snapshot: DashboardSnapshot | null = null) {
  const enabling: Record<string, ActionState> = {};
  const cancelling: Record<string, ActionState> = {};
  const page = {
    enabling,
    cancelling,
    feedback: { start: mock(() => {}), update: mock(() => {}) },
    accept: mock(() => {}),
    refusal: mock(() => {}),
    redraw: mock(() => {}),
    refreshSnapshot: mock(async () => snapshot),
    applySnapshot: mock(() => {}),
    keepCancelFocus: mock((_key: string, draw: () => void) => draw()),
  };
  const requestsFor = createAutoMergeRequests(
    page as unknown as Parameters<typeof createAutoMergeRequests>[0],
  );
  return { page, enabling, cancelling, requestsFor };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
const noAnswer = { status: undefined } as unknown as ActionRequestError;
const refused = { status: 422 } as unknown as ActionRequestError;

function postRejects(err: ActionRequestError) {
  spyOn(requests, 'postPullAction').mockRejectedValue(err);
}

function postAccepts() {
  return spyOn(requests, 'postPullAction').mockResolvedValue(
    new Response(null, { status: 204 }),
  );
}

type Refusal = [
  PullRequestItem,
  ActionRequestError,
  string,
  string,
  (next: ActionState) => void,
  { retryable?: ReadonlySet<unknown>; budget?: string },
];

test('an accepted enable clears its state and draws the choice', async () => {
  const post = postAccepts();
  const { page, enabling, requestsFor } = setUp();
  requestsFor.enable(item);
  expect(enabling[KEY]).toEqual({ phase: 'enabling' });
  expect(post.mock.calls[0]?.[0]).toBe('/api/v1/pull-requests/auto-merge');
  await settle();
  expect(enabling[KEY]).toBeUndefined();
  expect(page.accept).toHaveBeenCalledWith(item, true, expect.any(Response));
  expect(page.feedback.update).toHaveBeenCalledWith(
    `auto-merge:${KEY}`,
    expect.objectContaining({ phase: 'done', message: 'Auto-merge enabled.' }),
  );
});

test('an enable says it is working', () => {
  postAccepts();
  const { page, requestsFor } = setUp();
  requestsFor.enable(item);
  expect(page.feedback.start).toHaveBeenCalledWith(
    expect.objectContaining({
      actionKey: `auto-merge:${KEY}`,
      label: 'Enable auto-merge',
      phase: 'working',
      inline: 'Enabling auto-merge…',
      message: 'Enabling auto-merge…',
      announce: 'Enabling auto-merge…',
    }),
  );
});

test('an enable redraws only when no button was passed', () => {
  postAccepts();
  const bare = setUp();
  bare.requestsFor.enable(item);
  expect(bare.page.redraw).toHaveBeenCalledTimes(1);

  const button = {
    textContent: '',
    classList: { toggle: () => {}, add: () => {} },
    setAttribute: () => {},
    removeAttribute: () => {},
    disabled: false,
    dataset: {},
  } as unknown as HTMLButtonElement;
  const withButton = setUp();
  withButton.requestsFor.enable(item, button);
  expect(withButton.page.redraw).not.toHaveBeenCalled();
  expect(button.textContent).toBe('Enabling…');
});

test('an accepted cancel clears its state and draws the choice', async () => {
  postAccepts();
  const { page, cancelling, requestsFor } = setUp();
  requestsFor.cancel(item);
  expect(cancelling[KEY]).toEqual({ phase: 'requesting' });
  await settle();
  expect(cancelling[KEY]).toBeUndefined();
  expect(page.accept).toHaveBeenCalledWith(item, false, expect.any(Response));
  expect(page.feedback.update).toHaveBeenCalledWith(
    `cancel-auto-merge:${KEY}`,
    expect.objectContaining({
      phase: 'done',
      message: 'Auto-merge cancelled.',
    }),
  );
});

test('a cancel says it is working and always redraws', () => {
  const post = postAccepts();
  const { page, requestsFor } = setUp();
  requestsFor.cancel(item);
  expect(post.mock.calls[0]?.[0]).toBe(
    '/api/v1/pull-requests/auto-merge/cancel',
  );
  expect(page.feedback.start).toHaveBeenCalledWith(
    expect.objectContaining({
      actionKey: `cancel-auto-merge:${KEY}`,
      label: 'Cancel auto-merge',
      phase: 'working',
      inline: 'Cancelling auto-merge…',
      message: 'Cancelling auto-merge…',
      announce: 'Cancelling auto-merge…',
    }),
  );
  expect(page.redraw).toHaveBeenCalledTimes(1);
});

test('a cancel of a merge the forge holds uses the forge text', async () => {
  postAccepts();
  const { page, requestsFor } = setUp();
  requestsFor.cancel(heldItem);
  expect(page.feedback.start).toHaveBeenCalledWith(
    expect.objectContaining({
      inline: 'Cancelling the merge scheduled on f…',
      message: 'Cancelling the merge scheduled on f…',
      announce: 'Cancelling the merge scheduled on f…',
    }),
  );
  await settle();
  expect(page.feedback.update).toHaveBeenCalledWith(
    `cancel-auto-merge:${KEY}`,
    expect.objectContaining({
      message: 'Merge scheduled on f cancelled.',
      announce: 'Merge scheduled on f cancelled.',
    }),
  );
});

test('a refused enable goes to the page to show', async () => {
  postRejects(refused);
  const { page, enabling, requestsFor } = setUp();
  requestsFor.enable(item);
  await settle();
  expect(page.refusal).toHaveBeenCalledTimes(1);
  const [it, err, fkey, what, setState, options] = page.refusal.mock
    .calls[0] as unknown as Refusal;
  expect(it).toBe(item);
  expect(err).toBe(refused);
  expect(fkey).toBe(`auto-merge:${KEY}`);
  expect(what).toBe('enable auto-merge');
  expect(options).toEqual({
    retryable: AUTO_MERGE_RETRYABLE,
    budget: 'graphql',
  });
  const next: ActionState = { phase: 'failed' } as unknown as ActionState;
  setState(next);
  expect(enabling[KEY]).toBe(next);
  expect(page.keepCancelFocus).not.toHaveBeenCalled();
});

test('a refused cancel goes to the page to show, focus kept', async () => {
  postRejects(refused);
  const { page, enabling, cancelling, requestsFor } = setUp();
  requestsFor.cancel(item);
  await settle();
  expect(page.keepCancelFocus).toHaveBeenCalledWith(KEY, expect.any(Function));
  expect(page.refusal).toHaveBeenCalledTimes(1);
  const [it, err, fkey, what, setState, options] = page.refusal.mock
    .calls[0] as unknown as Refusal;
  expect(it).toBe(item);
  expect(err).toBe(refused);
  expect(fkey).toBe(`cancel-auto-merge:${KEY}`);
  expect(what).toBe('cancel auto-merge');
  expect(options).toEqual({ retryable: AUTO_MERGE_BUSY, budget: 'graphql' });
  const next: ActionState = { phase: 'failed' } as unknown as ActionState;
  setState(next);
  expect(cancelling[KEY]).toBe(next);
  expect(enabling[KEY]).toBeUndefined();
});

test('an enable with no answer that the re-read shows ran is done', async () => {
  postRejects(noAnswer);
  const data = snapshotWith(true);
  const { page, enabling, requestsFor } = setUp(data);
  requestsFor.enable(item);
  await settle();
  expect(enabling[KEY]).toBeUndefined();
  expect(page.feedback.update).toHaveBeenCalledWith(
    `auto-merge:${KEY}`,
    expect.objectContaining({ phase: 'done', message: 'Auto-merge enabled.' }),
  );
  expect(page.applySnapshot).toHaveBeenCalledWith(data, true);
  expect(page.refusal).not.toHaveBeenCalled();
});

test('an enable with no answer that the re-read shows did not run is refused', async () => {
  postRejects(noAnswer);
  const { page, requestsFor } = setUp(snapshotWith(false));
  requestsFor.enable(item);
  await settle();
  expect(page.applySnapshot).not.toHaveBeenCalled();
  expect(page.refusal).toHaveBeenCalledTimes(1);
  expect((page.refusal.mock.calls[0] as unknown as Refusal)[1]).toBe(noAnswer);
});

test('a cancel with no answer that the re-read shows ran is done', async () => {
  postRejects(noAnswer);
  const data = snapshotWith(false);
  const { page, cancelling, requestsFor } = setUp(data);
  requestsFor.cancel(item);
  await settle();
  expect(cancelling[KEY]).toBeUndefined();
  expect(page.feedback.update).toHaveBeenCalledWith(
    `cancel-auto-merge:${KEY}`,
    expect.objectContaining({
      phase: 'done',
      message: 'Auto-merge cancelled.',
    }),
  );
  expect(page.applySnapshot).toHaveBeenCalledWith(data, true);
  expect(page.refusal).not.toHaveBeenCalled();
});

test('a cancel with no answer is refused when the re-read shows it still on', async () => {
  postRejects(noAnswer);
  const { page, requestsFor } = setUp(snapshotWith(true));
  requestsFor.cancel(item);
  await settle();
  expect(page.applySnapshot).not.toHaveBeenCalled();
  expect(page.refusal).toHaveBeenCalledTimes(1);
});

test('a cancel with no answer is refused when the forge does not say', async () => {
  postRejects(noAnswer);
  const { page, requestsFor } = setUp(snapshotWith(null));
  requestsFor.cancel(item);
  await settle();
  expect(page.applySnapshot).not.toHaveBeenCalled();
  expect(page.refusal).toHaveBeenCalledTimes(1);
});

test('a merge under way is a refusal that passes, for arm and cancel alike', () => {
  const busy = new Error('being merged') as ActionRequestError;
  busy.status = 409;
  busy.code = 'not_mergeable';
  for (const set of [AUTO_MERGE_RETRYABLE, AUTO_MERGE_BUSY]) {
    expect(interpretActionFailure(busy, () => 'limited', set).kind).toBe(
      'failed',
    );
  }
  expect(interpretActionFailure(busy, () => 'limited').kind).toBe('locked');
});
