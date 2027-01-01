import { afterEach, expect, test, vi } from 'vitest';
import { HealthBanners } from '#lib/features/forge-health/index.js';
import { type BannersPage, wireBanners } from './wire-banners';

// What the page wires for the banners: that each input made after this is called,
// or changed after it, is read when used, that the Updating banner lands in the
// page's one error slot, and that stopping it lets go of the reset timer. Moved
// out of Dashboard.svelte's startDashboard (#6994).

const NOW = Date.parse('2026-10-22T12:00:00Z');
const resetsIn = (seconds: number) =>
  new Date(NOW + seconds * 1000).toISOString();

function setup() {
  document.body.innerHTML = '<div id="pr-rows"></div>';
  const s = {
    pulls: [] as unknown[],
    pullReads: 0,
    drawn: 0,
    redrawn: 0,
    reads: 0,
    gone: false,
    notices: [] as unknown[],
    locks: { limited: { phase: 'locked', code: 'rate_limited' } } as Record<
      string,
      unknown
    >,
    forges: [
      {
        forge: 'github',
        reachable: true,
        rateLimits: [
          { name: 'rest', limit: 5000, remaining: 0, resetsAt: resetsIn(5) },
        ],
      },
    ],
  };
  const banners = new HealthBanners();
  const page = {
    dashboard: {
      get forges() {
        return s.forges;
      },
      generatedAt: '2026-10-22T12:00:00Z',
    },
    banners,
    drawNow: () => {
      s.drawn += 1;
    },
    destroyed: () => s.gone,
    pulls: () => {
      s.pullReads += 1;
      return s.pulls;
    },
    lockStates: () => [s.locks],
    redrawRows: () => {
      s.redrawn += 1;
    },
    read: () => {
      s.reads += 1;
      return Promise.resolve();
    },
    notify: (notice: unknown) => {
      s.notices.push(notice);
    },
  } as unknown as BannersPage;
  return { s, banners, page, wired: wireBanners(page) };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

test('returns what the page reads from the banners', () => {
  const { wired } = setup();
  wired.stop();
  for (const name of [
    'renderEarlierData',
    'rateLimitsRead',
    'showError',
    'clearError',
    'stop',
    'updating',
  ])
    expect(wired, name).toHaveProperty(name);
});

test('the earlier data notice reads the pull requests and the rows list when used', () => {
  const { s, wired } = setup();
  wired.stop();
  expect(s.pullReads).toBe(0);
  wired.renderEarlierData();
  expect(s.pullReads).toBe(1);
  expect(s.drawn).toBe(1);
  // The issues page lists no pull requests: nothing is read or drawn.
  document.getElementById('pr-rows')?.remove();
  wired.renderEarlierData();
  expect(s.pullReads).toBe(1);
  expect(s.drawn).toBe(1);
});

test('an error shows on the page banner and is drawn, unless the page has gone', () => {
  const { s, banners, wired } = setup();
  wired.stop();
  wired.showError('down');
  expect(banners.error?.message).toBe('down');
  expect(s.drawn).toBe(1);
  wired.clearError();
  expect(banners.error).toBeNull();
  expect(s.drawn).toBe(2);
  s.gone = true;
  wired.showError('late');
  expect(banners.error).toBeNull();
  expect(s.drawn).toBe(2);
});

test('the Updating banner takes the page error slot, draws and draws the rows', () => {
  const { s, banners, wired } = setup();
  wired.stop();
  wired.updating.restarting(true);
  expect(banners.error?.calm).toBe(true);
  expect(wired.updating.on).toBe(true);
  expect(s.drawn).toBe(1);
  expect(s.redrawn).toBe(1);
  wired.updating.restarting(false);
  expect(banners.error).toBeNull();
  expect(s.redrawn).toBe(2);
});

test('the Updating banner draws nothing once the page has gone', () => {
  const { s, wired } = setup();
  wired.stop();
  s.gone = true;
  wired.updating.restarting(true);
  expect(s.drawn).toBe(0);
  expect(s.redrawn).toBe(0);
});

test('at the reset it drops the locks, reads the lock states and says so', async () => {
  vi.useFakeTimers({ now: NOW });
  const { s, wired } = setup();
  // The page's lock maps are made and replaced after this is called.
  const later = { limited: { phase: 'locked', code: 'rate_limited' } };
  s.locks = later;
  wired.rateLimitsRead();
  vi.advanceTimersByTime(6000);
  await Promise.resolve();
  await Promise.resolve();
  expect(later).toEqual({});
  expect(s.reads).toBe(1);
  expect(s.redrawn).toBe(1);
  expect(s.notices).toEqual([
    {
      title: 'Rate limit',
      message: 'Rate limit reset, actions available again',
      announce: 'Rate limit reset, actions available again',
    },
  ]);
  wired.stop();
});

test('stopping lets go of the reset timer', async () => {
  vi.useFakeTimers({ now: NOW });
  const { s, wired } = setup();
  wired.rateLimitsRead();
  expect(vi.getTimerCount()).toBe(1);
  wired.stop();
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(60_000);
  await Promise.resolve();
  expect(s.reads).toBe(0);
  expect(s.notices).toEqual([]);
});
