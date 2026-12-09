import { afterEach, expect, test, vi } from 'vitest';
import type { PullRequestItem, QueuedActionItem } from '#lib/data/wire.js';
import { createQueueOffers, type QueueOffersPage } from './queue-offers.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const pr = (extra: Partial<PullRequestItem> = {}) =>
  ({ forge: 'f', repo: 'o/n', number: 7, ...extra }) as PullRequestItem;

const queued = {
  id: 'q1',
  action: 'update_branch',
  status: 'queued',
  fullName: 'o/n',
  number: 7,
} as unknown as QueuedActionItem;

function setUp(over: Partial<QueueOffersPage> = {}) {
  const page: QueueOffersPage = {
    cancels: {
      live: (q) => q ?? null,
      run: vi.fn().mockResolvedValue(true),
    },
    lock: () => ({ reason: 'Spent', code: 'rate_limited', resetsAt: '' }),
    actionsOpen: () => true,
    queueable: () => 'update_branch',
    verbs: { update_branch: 'update' } as QueueOffersPage['verbs'],
    labels: { update_branch: 'Update branch' } as QueueOffersPage['labels'],
    text: () => 'Update branch queued',
    announce: vi.fn(),
    showError: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    signIn: vi.fn(),
    ...over,
  };
  return { page, offers: createQueueOffers(page) };
}

test('an offer needs a spent budget, an open host and a queueable action', () => {
  expect(setUp().offers.offer(pr())?.label).toMatch(/^Queue update for /);
  expect(setUp({ lock: () => null }).offers.offer(pr())).toBeNull();
  expect(
    setUp({ lock: () => ({ reason: 'x', code: 'other' }) }).offers.offer(pr()),
  ).toBeNull();
  expect(setUp({ actionsOpen: () => false }).offers.offer(pr())).toBeNull();
  expect(setUp({ queueable: () => null }).offers.offer(pr())).toBeNull();
});

test('a row already queued is offered nothing', () => {
  const { offers } = setUp({
    cancels: { live: (q) => q ?? null, run: vi.fn() },
  });
  expect(offers.offer(pr({ queued }))).toBeNull();
});

test('the cell draws the button from the offer, or nothing', () => {
  const draw = vi.fn(() => document.createElement('button'));
  expect(setUp().offers.cell(pr(), draw)).not.toBeNull();
  expect(draw).toHaveBeenCalledOnce();
  expect(setUp({ lock: () => null }).offers.cell(pr(), draw)).toBeNull();
});

test('sending posts the request, says so and refreshes', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue({ status: 201, json: async () => queued });
  vi.stubGlobal('fetch', fetchMock);
  const { offers, page } = setUp();
  expect(await offers.forReset(pr(), 'update_branch')).toBe(true);
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
    action: 'update_branch',
    forge: 'f',
    fullName: 'o/n',
    number: 7,
  });
  expect(page.announce).toHaveBeenCalledWith('Update branch queued for o/n#7.');
  expect(page.refresh).toHaveBeenCalledWith(true);
});

test('a refused request is said and resolves false', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      status: 500,
      headers: new Headers(),
      json: async () => ({}),
      text: async () => '',
    }),
  );
  const { offers, page } = setUp();
  expect(await offers.forReset(pr(), 'update_branch')).toBe(false);
  expect(page.showError).toHaveBeenCalledWith(
    expect.stringContaining("Couldn't queue the update for o/n#7"),
  );
});

test('a session that ended sends the user to sign in', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ status: 401 }));
  const { offers, page } = setUp();
  expect(await offers.forReset(pr(), 'update_branch')).toBe(false);
  expect(page.signIn).toHaveBeenCalled();
});

test('cancelling announces, then refreshes', async () => {
  const { offers, page } = setUp();
  await offers.cancel(queued);
  expect(page.announce).toHaveBeenCalledWith(
    'Cancelled Update branch for o/n#7.',
  );
  expect(page.refresh).toHaveBeenCalled();
});

test('a refused cancel is said', async () => {
  const run = vi.fn().mockRejectedValue(new Error('nope'));
  const { offers, page } = setUp({ cancels: { live: (q) => q ?? null, run } });
  await offers.cancel(queued);
  expect(page.showError).toHaveBeenCalledWith(
    "Couldn't cancel the queued action: nope",
  );
});
