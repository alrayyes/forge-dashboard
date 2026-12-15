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

test('names the rows of a forge that is down, and stops once it answers', () => {
  const t = setup();
  t.forges(down);
  expect(t.banners.notice.map((f) => f.label.toLowerCase())).toEqual([
    'github',
  ]);

  t.forges(up);
  expect(t.banners.notice).toEqual([]);
});

test('a view that lists no pull requests says nothing of earlier data', () => {
  const t = setup();
  t.facts.listsPulls = false;
  t.forges(down);
  expect(t.banners.notice).toEqual([]);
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
