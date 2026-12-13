/// <reference types="bun" />
// What a bot pull request's commands send: one bot-neutral operation, so the
// request never names the bot the server can read off the pull request.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createDependabot } from './dependabot.js';
import { createQueueOffers, type QueueOffersPage } from './queue-offers.js';
import { createRenovate } from './renovate.js';

const item = {
  forge: 'github',
  repo: 'o/r',
  number: 1,
  allowedActions: [],
} as unknown as PullRequestItem;

const target = { forge: 'github', fullName: 'o/r', number: 1 };

const realFetch = globalThis.fetch;
const realDocument = globalThis.document;
let posts: { url: string; body: unknown }[] = [];

beforeEach(() => {
  posts = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    posts.push({ url, body: JSON.parse(init.body as string) });
    return new Response(null, {
      status: url.endsWith('queued-actions') ? 500 : 204,
    });
  }) as unknown as typeof fetch;
  globalThis.document = {
    activeElement: null,
    getElementById: () => null,
  } as unknown as Document;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  globalThis.document = realDocument;
});

const noop = () => {};

const page = {
  states: {},
  cancelStates: {},
  feedback: { start: noop, update: noop },
  markSent: noop,
  drawCounts: noop,
  queuedInfo: noop,
  confirm: noop,
  render: noop,
  redraw: noop,
  refresh: async () => {},
  focusWaitChip: noop,
  refusal: noop,
  proactiveLock: () => null,
};

const dependabot = () =>
  createDependabot(page as unknown as Parameters<typeof createDependabot>[0]);

const renovate = () =>
  createRenovate(page as unknown as Parameters<typeof createRenovate>[0]);

const button = () =>
  ({
    id: 'b',
    setAttribute: noop,
    removeAttribute: noop,
  }) as unknown as HTMLButtonElement;

test.each(['rebase', 'recreate'] as const)('Dependabot %s', async (action) => {
  await dependabot().send(item, action, button());
  expect(posts).toEqual([
    { url: '/api/v1/pull-requests/bot-rebase', body: { ...target, action } },
  ]);
});

test('Renovate rebase', async () => {
  await renovate().send(item);
  expect(posts).toEqual([
    {
      url: '/api/v1/pull-requests/bot-rebase',
      body: { ...target, action: 'rebase' },
    },
  ]);
});

test('cancelling a requested rebase', () => {
  const offer = renovate().cancelOffer({
    ...item,
    allowedActions: [{ action: 'cancel_renovate_rebase' }],
  } as unknown as PullRequestItem);
  if (!offer || 'lock' in offer) throw new Error('no cancel offered');
  offer.press(button());
  expect(posts).toEqual([
    { url: '/api/v1/pull-requests/bot-rebase/cancel', body: target },
  ]);
});

test.each([
  ['dependabot_rebase', 'bot_rebase'],
  ['renovate_rebase', 'bot_rebase'],
  ['update_branch', 'update_branch'],
] as const)('queueing %s sends %s', async (offered, sent) => {
  const queue = createQueueOffers({
    verbs: { [offered]: 'rebase' },
    showError: noop,
  } as unknown as QueueOffersPage);
  await queue.forReset(item, offered);
  expect(posts).toEqual([
    { url: '/api/v1/queued-actions', body: { ...target, action: sent } },
  ]);
});
