import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import '../../forge-labels-fixture';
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

const github = (remaining: number): Forge => ({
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

  expect(show([github(4000)])).toBeGreaterThan(0);

  expect(el.querySelector('#forge-health-live')).toBe(live);
  expect(live.textContent).toBe('GitHub reachable');
});

test('writes nothing while only the counts change', () => {
  const { show, live } = draw([github(4000)]);

  expect(show([github(3900)])).toBe(0);
  expect(show([github(3800)])).toBe(0);
  expect(live.textContent).toBe('GitHub reachable');
});

test('writes again when the state changes', () => {
  const { show, live } = draw([github(4000)]);

  expect(show([github(0)])).toBeGreaterThan(0);
  expect(live.textContent).toBe('GitHub reachable, rate limited');
});

// The chips' styles moved with them, the pulse's keyframes included.
test('a chip is drawn as a pill whose dot pulses', () => {
  const { el } = draw([github(0)]);
  const chip = el.querySelector('.forge-health') as HTMLElement;
  const dot = chip.querySelector('.pulse-dot') as HTMLElement;

  expect(getComputedStyle(chip).borderRadius).toBe('999px');
  expect(getComputedStyle(dot).width).toBe('7px');
  expect(dot.getAnimations().length).toBe(
    matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1,
  );
});
