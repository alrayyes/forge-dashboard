import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { formatTime, setTimezoneSetting } from '../../time.svelte.js';
import RateLimitBanner from './RateLimitBanner.svelte';
import type { RateLimitAlert } from './rate-limit-banner.js';

// The banner for a spent or low request budget, as the page redraws it: it
// hands over a new list every second. The states a reader sees are stories.

const mounted: ReturnType<typeof mount>[] = [];
const now = Date.parse('2030-01-01T12:00:00Z');
const resetsAt = '2030-01-01T12:10:00Z';

const spent: RateLimitAlert = {
  kind: 'readonly',
  forge: 'github',
  label: 'GitHub',
  rest: true,
  graphql: true,
  resetsAt,
};
const low: RateLimitAlert = {
  kind: 'low',
  label: 'GitHub REST',
  resetsAt,
  remaining: 200,
  limit: 5000,
  band: 'under 5%',
};

function draw(first: RateLimitAlert[]) {
  const held = new SvelteMap<string, RateLimitAlert[]>([['alerts', first]]);
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(
    mount(RateLimitBanner, {
      target: el,
      props: {
        get alerts() {
          return held.get('alerts') ?? [];
        },
      },
    }),
  );
  flushSync();
  const banner = () => el.querySelector<HTMLElement>('#rate-limit-banner');
  const text = (selector: string) =>
    [...el.querySelectorAll(selector)].map((n) => n.textContent?.trim());
  return {
    el,
    banner,
    labels: () => text('.rate-limit-banner-label'),
    timers: () => text('.rate-limit-banner-timer'),
    show(alerts: RateLimitAlert[]) {
      held.set('alerts', [...alerts]);
      flushSync();
    },
  };
}

function watch(node: Node) {
  const observer = new MutationObserver(() => {});
  observer.observe(node, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
  });
  return () => observer.takeRecords();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  setTimezoneSetting('UTC');
});

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  setTimezoneSetting('');
  vi.useRealTimers();
});

test('draws nothing with no budget to speak of', () => {
  const { el } = draw([]);

  expect(el.childElementCount).toBe(0);
});

test('a spent budget is an alert, with a Why? per row and one What still works', () => {
  const { el, banner } = draw([
    spent,
    { ...spent, forge: 'forgejo', label: 'Forgejo' },
  ]);

  expect(banner()?.getAttribute('role')).toBe('alert');
  expect(el.querySelectorAll('.rate-limit-banner-row')).toHaveLength(2);
  expect(el.querySelectorAll('details.rate-limit-why')).toHaveLength(2);
  expect(el.querySelectorAll('details.rate-limit-still-works')).toHaveLength(1);
  expect(banner()?.lastElementChild?.className).toContain(
    'rate-limit-still-works',
  );
  expect(
    banner()?.querySelector('.rate-limit-banner-row + details')?.className,
  ).toContain('rate-limit-why');
});

test('a low budget is a status with neither disclosure', () => {
  const { el, banner } = draw([low]);

  expect(banner()?.getAttribute('role')).toBe('status');
  expect(el.querySelector('.rate-limit-banner-row.low')).not.toBeNull();
  expect(el.querySelector('details')).toBeNull();
});

test('the countdown counts in place, hidden from assistive tech', () => {
  const part = draw([spent]);
  const node = part.banner() as HTMLElement;
  const label = node.querySelector('.rate-limit-banner-label') as Node;
  const spoken = watch(label);
  const timer = node.querySelector('.rate-limit-banner-timer');
  expect(timer?.getAttribute('aria-hidden')).toBe('true');
  expect(part.timers()).toEqual(['resets in 10m 0s']);

  vi.setSystemTime(now + 1000);
  part.show([spent]);

  expect(part.timers()).toEqual(['resets in 9m 59s']);
  expect(part.banner()).toBe(node);
  expect(node.querySelector('.rate-limit-banner-timer')).toBe(timer);
  expect(spoken()).toEqual([]);
});

test('a count that moves inside its band keeps the banner', () => {
  const part = draw([low]);
  const node = part.banner();

  part.show([{ ...low, remaining: 150 }]);

  expect(part.banner()).toBe(node);
  expect(part.timers()[0]).toContain('150 of');
});

test('an opened Why? stays open and focused while the countdown runs', () => {
  const part = draw([spent]);
  const details = part.el.querySelector<HTMLDetailsElement>('.rate-limit-why');
  const summary = details?.querySelector('summary');
  if (details) details.open = true;
  summary?.focus();

  vi.setSystemTime(now + 5000);
  part.show([spent]);

  expect(details?.isConnected).toBe(true);
  expect(details?.open).toBe(true);
  expect(document.activeElement).toBe(summary);
});

test('a new band draws the banner anew, so it is heard again', () => {
  const part = draw([low]);
  const node = part.banner();

  part.show([{ ...low, remaining: 60, band: 'under 2%' }]);

  expect(part.banner()).not.toBe(node);
  expect(part.labels()[0]).toContain('under 2% left');
});

test('a budget that runs out draws a new banner, assertive', () => {
  const part = draw([low]);
  const node = part.banner();

  part.show([spent]);

  expect(part.banner()).not.toBe(node);
  expect(part.banner()?.getAttribute('role')).toBe('alert');
});

test('a changed zone redraws the reset times by itself', () => {
  const part = draw([spent]);
  const node = part.banner();
  expect(part.labels()[0]).toContain(formatTime(resetsAt, 'UTC'));

  setTimezoneSetting('Asia/Kolkata');
  flushSync();

  expect(part.banner()).not.toBe(node);
  expect(part.labels()[0]).toContain(formatTime(resetsAt, 'Asia/Kolkata'));
});

test('the banner goes once nothing is left to say', () => {
  const part = draw([spent]);

  part.show([]);

  expect(part.banner()).toBeNull();
});

test('a reset date that stops being another day leaves the spoken label alone', () => {
  vi.setSystemTime(Date.parse('2030-01-01T23:55:00Z'));
  const overnight = { ...spent, resetsAt: '2030-01-02T00:05:00Z' };
  const part = draw([overnight]);
  const node = part.banner() as HTMLElement;
  const label = node.querySelector('.rate-limit-banner-label') as Node;
  const before = part.labels();
  const spoken = watch(label);

  vi.setSystemTime(Date.parse('2030-01-02T00:01:00Z'));
  part.show([overnight]);

  expect(part.banner()).toBe(node);
  expect(part.labels()).toEqual(before);
  expect(spoken()).toEqual([]);
});

test('only low budgets box the banner as a warning', () => {
  const part = draw([low]);
  expect(part.banner()?.classList).toContain('low-only');

  part.show([low, spent]);
  expect(part.banner()?.classList).not.toContain('low-only');
});
