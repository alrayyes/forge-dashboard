import { afterEach, expect, test, vi } from 'vitest';
import { checkServiceStatus } from '#lib/data/service-status.svelte.js';
import { setTimezoneSetting } from '#lib/time.svelte.js';
import { type PageClockPage, wirePageClock } from './wire-page-clock';

// What the page wires on its clock and outside news: that the status resource's
// answer, each second and a changed time zone reach the page's functions, and
// that each stop lets go of its own subscription and no other. Moved out of
// Dashboard.svelte's startDashboard (#6994).

const realFetch = globalThis.fetch;
let zone = 0;
const nextZone = () => {
  zone += 1;
  return `Zone/${zone}`;
};

function setup() {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  const s = {
    generatedAt: null as string | null,
    syncs: 0,
    ticks: 0,
    banners: 0,
    boards: 0,
  };
  const page = {
    dashboard: {
      get generatedAt() {
        return s.generatedAt;
      },
    },
    updating: {
      sync: () => {
        s.syncs += 1;
      },
    },
    feedbackUI: {
      tick: () => {
        s.ticks += 1;
      },
    },
    renderEarlierData: () => {
      s.banners += 1;
    },
    renderPRBoard: () => {
      s.boards += 1;
    },
  } as unknown as PageClockPage;
  return { s, wired: wirePageClock(page) };
}

// The status resource answers with a phase the module has not said before, so
// its listeners are told.
let version = 0;
async function statusAnswers() {
  version += 1;
  globalThis.fetch = (() =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ phase: 'ready', version: `v${version}` }),
    })) as unknown as typeof fetch;
  await checkServiceStatus();
}

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.useRealTimers();
});

test('returns the three ways to stop', () => {
  const { wired } = setup();
  for (const stop of Object.values(wired)) stop();
  expect(Object.keys(wired)).toEqual([
    'stopServiceStatus',
    'stopTick',
    'stopTimezone',
  ]);
});

test('each second runs the feedback tick and the earlier data notice', () => {
  const { s, wired } = setup();
  vi.advanceTimersByTime(3000);
  expect(s.ticks).toBe(3);
  expect(s.banners).toBe(3);
  wired.stopTick();
  wired.stopServiceStatus();
  wired.stopTimezone();
});

test('stopping the tick ends the timer and leaves the other two', async () => {
  const { s, wired } = setup();
  wired.stopTick();
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(5000);
  expect(s.ticks).toBe(0);
  await statusAnswers();
  expect(s.syncs).toBe(1);
  s.generatedAt = 'x';
  setTimezoneSetting(nextZone());
  expect(s.boards).toBe(1);
  wired.stopServiceStatus();
  wired.stopTimezone();
});

test('a status answer syncs the Updating banner until its stop', async () => {
  const { s, wired } = setup();
  await statusAnswers();
  expect(s.syncs).toBe(1);
  wired.stopServiceStatus();
  await statusAnswers();
  expect(s.syncs).toBe(1);
  wired.stopTick();
  wired.stopTimezone();
});

test('a changed zone redraws the notice and the board once drawn, until its stop', () => {
  const { s, wired } = setup();
  // Nothing drawn yet: the first snapshot reads the zone.
  setTimezoneSetting(nextZone());
  expect([s.banners, s.boards]).toEqual([0, 0]);
  s.generatedAt = '2026-10-22T12:00:00Z';
  setTimezoneSetting(nextZone());
  expect([s.banners, s.boards]).toEqual([1, 1]);
  wired.stopTimezone();
  setTimezoneSetting(nextZone());
  expect([s.banners, s.boards]).toEqual([1, 1]);
  wired.stopTick();
  wired.stopServiceStatus();
});

test('the page is read when used: a generatedAt set after this is seen', () => {
  const { s, wired } = setup();
  s.generatedAt = 'later';
  setTimezoneSetting(nextZone());
  expect(s.boards).toBe(1);
  wired.stopTick();
  wired.stopServiceStatus();
  wired.stopTimezone();
});
