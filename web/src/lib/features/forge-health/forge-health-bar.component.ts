import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import '../../data/forge-labels-fixture';
import { ForgeHealthBar } from './index.js';

// The toolbar's forge health: the chips, and the one polite live region that
// says the state (WCAG 4.1.3). The chips' own wording is in the stories.

type Forge = {
  forge: string;
  reachable: boolean;
  rateLimits?: {
    name: 'rest' | 'graphql';
    limit: number;
    remaining: number;
    resetsAt: string;
  }[];
};

const mounted: ReturnType<typeof mount>[] = [];

function draw(first: Forge[]) {
  const held = new SvelteMap([['forges', first]]);
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(
    mount(ForgeHealthBar, {
      target: el,
      props: {
        get forges() {
          return held.get('forges') ?? [];
        },
        ago: (iso: string) => iso,
      },
    }),
  );
  flushSync();
  const live = el.querySelector('#forge-health-live') as HTMLElement;
  const observer = new MutationObserver(() => {});
  observer.observe(live, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
  });
  /** Takes a new snapshot's forges, and counts what the region had written. */
  const show = (next: Forge[]) => {
    held.set('forges', next);
    flushSync();
    return observer.takeRecords().length;
  };
  return { el, live, show };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

const said = (state: string) => `GitHub ${state}`;

const budget = (remaining: number): Forge => ({
  forge: 'github',
  reachable: true,
  rateLimits: [
    {
      name: 'rest',
      limit: 5000,
      remaining,
      resetsAt: new Date(Date.now() + 3_600_000).toISOString(),
    },
  ],
});

test('draws the chips and, after them, an empty polite region', () => {
  const { el, live } = draw([]);

  expect([...el.children].map((c) => c.id)).toEqual([
    'forge-health',
    'forge-health-live',
  ]);
  expect(live.textContent).toBe('');
  expect(live.getAttribute('role')).toBe('status');
  expect(live.getAttribute('aria-live')).toBe('polite');
  expect(live.getAttribute('aria-atomic')).toBe('true');
  expect(live.className).toContain('sr-only');
});

test('says the state once it is known, in the same element', () => {
  const { el, live, show } = draw([]);

  expect(show([budget(4000)])).toBeGreaterThan(0);

  expect(el.querySelector('#forge-health-live')).toBe(live);
  expect(live.textContent).toBe(said('reachable'));
});

test('writes nothing while only the counts change', () => {
  const { show, live } = draw([budget(4000)]);

  expect(show([budget(3900)])).toBe(0);
  expect(show([budget(3800)])).toBe(0);
  expect(live.textContent).toBe(said('reachable'));
});

test('writes again when the state changes', () => {
  const { show, live } = draw([budget(4000)]);

  expect(show([budget(0)])).toBeGreaterThan(0);
  expect(live.textContent).toBe(said('reachable, rate limited'));
});

test('a healthy forge draws no chip, only the words (#3681)', () => {
  const { el, live } = draw([budget(4000)]);

  expect(el.querySelector('#forge-health .forge-health')).toBeNull();
  expect(live.textContent).toBe(said('reachable'));
});

test('says an outage once, and the recovery once', () => {
  const { show, live } = draw([budget(4000)]);
  const down = { ...budget(4000), reachable: false };

  expect(show([down])).toBeGreaterThan(0);
  expect(live.textContent).toBe(said('unreachable'));
  expect(show([{ ...down }])).toBe(0);

  expect(show([budget(4000)])).toBeGreaterThan(0);
  expect(live.textContent).toBe(said('reachable'));
  expect(show([budget(4000)])).toBe(0);
});

test('a low budget is said again only when its band changes (#1812)', () => {
  const { show, live } = draw([budget(4000)]);

  expect(show([budget(200)])).toBeGreaterThan(0);
  expect(live.textContent).toMatch(/rate limit low.*under 5%/i);
  expect(live.textContent).not.toMatch(/rate limited/i);
  expect(show([budget(150)])).toBe(0);
  expect(show([budget(110)])).toBe(0);

  expect(show([budget(60)])).toBeGreaterThan(0);
  expect(live.textContent).toMatch(/under 2%/i);

  expect(show([budget(0)])).toBeGreaterThan(0);
  expect(live.textContent).toMatch(/rate limited/i);
  expect(show([budget(0)])).toBe(0);

  expect(show([budget(4900)])).toBeGreaterThan(0);
  expect(live.textContent).not.toMatch(/rate limited/i);
});

// The chips' styles moved with them, the pulse's keyframes included.
test('a chip is drawn as a pill whose dot pulses', () => {
  const { el } = draw([budget(0)]);
  const chip = el.querySelector('.forge-health') as HTMLElement;
  const dot = chip.querySelector('.pulse-dot') as HTMLElement;

  expect(getComputedStyle(chip).borderRadius).toBe('999px');
  expect(getComputedStyle(dot).width).toBe('7px');
  expect(dot.getAnimations().length).toBe(
    matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1,
  );
});
