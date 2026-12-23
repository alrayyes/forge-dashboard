import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import RateLimitGauge from './RateLimitGauge.svelte';
import { setTimezoneSetting } from './time.svelte.js';

// One budget bar, drawn the same on Insights and the Live details (#7573).
// The Insights specs hold its class names, so these pin them too.

const NOW = Date.parse('2026-01-01T12:00:00Z');
const AHEAD = '2026-01-01T13:30:00Z';

const budget = (remaining: number, resetsAt = AHEAD) => ({
  name: 'rest' as const,
  limit: 5000,
  remaining,
  resetsAt,
});

const gauge = () =>
  document.querySelector<HTMLElement>('.rate-limit-budget') as HTMLElement;
const fill = () =>
  document.querySelector<HTMLElement>('.rate-limit-fill') as HTMLElement;

afterEach(() => document.body.replaceChildren());

test('a healthy budget shows its count, a good fill and its reset', async () => {
  await render(RateLimitGauge, {
    kind: 'REST',
    budget: budget(4000),
    now: NOW,
  });
  expect(gauge().dataset.rateLimitKind).toBe('REST');
  expect(gauge().classList.contains('rl-exhausted')).toBe(false);
  expect(gauge().querySelector('.rate-limit-count')?.textContent).toBe(
    '4,000 of 5,000 left',
  );
  expect(fill().classList.contains('rl-good')).toBe(true);
  expect(fill().style.width).toBe('80%');
  expect(gauge().querySelector('.rate-limit-reset')?.textContent).toMatch(
    /^resets at /,
  );
});

test('a low budget turns the fill critical without the spent variant', async () => {
  await render(RateLimitGauge, { kind: 'REST', budget: budget(100), now: NOW });
  expect(fill().classList.contains('rl-critical')).toBe(true);
  expect(gauge().classList.contains('rl-exhausted')).toBe(false);
});

test('a spent budget gets the spent variant and says so', async () => {
  await render(RateLimitGauge, { kind: 'REST', budget: budget(0), now: NOW });
  expect(gauge().classList.contains('rl-exhausted')).toBe(true);
  expect(gauge().querySelector('.rate-limit-reset')?.textContent).toMatch(
    /^Rate limit exceeded, resets at /,
  );
});

test('a budget the forge did not report says so', async () => {
  await render(RateLimitGauge, { kind: 'GraphQL', budget: undefined });
  expect(gauge().dataset.rateLimitKind).toBeUndefined();
  expect(gauge().querySelector('.rate-limit-note')?.textContent).toBe(
    'Not reported.',
  );
  expect(document.querySelector('.rate-limit-bar')).toBeNull();
});

test('a known poll cost is shown, an unknown one is left out', async () => {
  await render(RateLimitGauge, {
    kind: 'GraphQL',
    budget: {
      ...budget(4000),
      name: 'graphql',
      pollCost: { state: 'known', points: 3 },
    },
    now: NOW,
  });
  expect(document.querySelector('.rate-limit-cost')?.textContent).toBe(
    'Last poll cost 3 points',
  );
});

// A saved zone is the one the reset time reads in, whatever zone the browser
// reports (#996). Moved from tests/timezone.spec.ts (#5931).
test('a saved zone sets the reset time shown, not the browser zone', async () => {
  setTimezoneSetting('Europe/Amsterdam');
  await render(RateLimitGauge, {
    kind: 'REST',
    budget: budget(0, '2026-01-01T13:00:00Z'),
    now: NOW,
  });
  expect(gauge().querySelector('.rate-limit-reset')?.textContent).toMatch(
    /14:00 (?:CEST|CET|GMT\+1)|02:00 PM (?:CET|GMT\+1)/,
  );
  setTimezoneSetting('');
});

// A zone that arrives after the first draw redraws the time without a reload
// (#996). Moved from tests/timezone.spec.ts (#5931).
test('a saved zone that arrives after the first draw redraws the reset time', async () => {
  setTimezoneSetting('Pacific/Auckland');
  await render(RateLimitGauge, { kind: 'REST', budget: budget(0), now: NOW });
  const reset = () => gauge().querySelector('.rate-limit-reset')?.textContent;
  const before = reset();
  expect(before).toMatch(/NZ|GMT\+13/);
  setTimezoneSetting('UTC');
  await expect.poll(reset).toMatch(/UTC/);
  expect(reset()).not.toBe(before);
  setTimezoneSetting('');
});

test('a forge with no limit says so, with no bar and a name that says it', async () => {
  await render(RateLimitGauge, {
    kind: 'REST',
    budget: undefined,
    rateLimitKind: 'unlimited',
    chart: true,
    forge: 'Forgejo',
  });
  expect(gauge().textContent).toContain('No limit reported');
  expect(gauge().textContent).not.toContain('Not reported');
  expect(gauge().querySelector('.rate-limit-bar')).toBeNull();
  expect(gauge().getAttribute('aria-label')).toBe(
    'Forgejo REST: no limit reported',
  );
});

test('a forge that has a limit and sent none still says not reported', async () => {
  await render(RateLimitGauge, {
    kind: 'REST',
    budget: undefined,
    rateLimitKind: 'unreported',
  });
  expect(gauge().textContent).toContain('Not reported.');
  expect(gauge().textContent).not.toContain('No limit');
});

test('a budget the forge did report is drawn whatever the kind says', async () => {
  await render(RateLimitGauge, {
    kind: 'REST',
    budget: budget(4000),
    rateLimitKind: 'unlimited',
    now: NOW,
  });
  expect(gauge().textContent).not.toContain('No limit');
  expect(fill()).not.toBeNull();
});
