/// <reference types="bun" />
import { afterEach, expect, test } from 'bun:test';
import { createBannerDraws, HealthBanners } from './health-banners.svelte';

// What the banners are told as forges fail and recover (#6991).

const down = {
  forge: 'github',
  reachable: false,
  errorKind: 'unreachable',
  staleSince: '2020-01-01T00:00:00Z',
};
const up = { forge: 'github', reachable: true };

type Forges = Parameters<typeof createBannerDraws>[1]['said']['forges'];

let stop = () => {};
afterEach(() => stop());

function setup() {
  const facts = {
    said: { forges: [] as unknown as Forges, generatedAt: null },
    listsPulls: true,
    destroyed: false,
  };
  const banners = new HealthBanners();
  const draws = createBannerDraws(banners, {
    said: facts.said,
    firstRefreshDone: () => true,
    listsPulls: () => facts.listsPulls,
    pulls: () => [{ forge: 'github', status: { code: 'forge_unreachable' } }],
    draw: () => {},
    destroyed: () => facts.destroyed,
    lockStates: () => [],
    redrawRows: () => {},
    read: async () => {},
    resetDone: () => {},
  });
  stop = draws.stop;
  const forges = (...list: object[]) => {
    facts.said.forges = list as unknown as Forges;
    draws.rateLimitsRead();
  };
  return { facts, banners, draws, forges };
}

test('names a forge that is down, and stops once it answers', () => {
  const t = setup();
  t.forges(down);
  expect(t.banners.down.map((f) => f.forge)).toEqual(['github']);
  expect(t.banners.earlier).toBe(true);
  expect(t.banners.notice).toEqual([]);

  t.forges(up);
  expect(t.banners.down).toEqual([]);
  expect(t.banners.earlier).toBe(false);
});

test('a view that lists no pull requests says nothing of earlier data', () => {
  const t = setup();
  t.facts.listsPulls = false;
  t.forges(down);
  expect(t.banners.earlier).toBe(false);
});

test('a spent rate limit has its own banner, not the unreachable one', () => {
  const t = setup();
  t.forges({
    ...down,
    errorKind: 'rate_limited',
    rateLimits: [
      {
        name: 'rest',
        limit: 5000,
        remaining: 0,
        resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    ],
  });
  expect(t.banners.rateLimits.map((a) => a.kind)).toEqual(['readonly']);
  expect(t.banners.down).toEqual([]);
});

test('the error banner is new each time, and quiet once the page is gone', () => {
  const t = setup();
  t.draws.showError('no');
  const first = t.banners.error;
  t.draws.showError('no');
  expect(t.banners.error).not.toBe(first);
  t.draws.clearError();
  expect(t.banners.error).toBeNull();
  t.facts.destroyed = true;
  t.draws.showError('late');
  expect(t.banners.error).toBeNull();
});
