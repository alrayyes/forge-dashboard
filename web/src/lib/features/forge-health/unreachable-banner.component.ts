import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import { setTimezoneSetting } from '../../time.svelte.js';
import UnreachableBanner from './UnreachableBanner.svelte';
import type { DownForge } from './unreachable-banner.js';

// The banner that says a forge is unreachable, as the page redraws it: it hands
// over a new list every second. The states a reader sees are stories.

const mounted: ReturnType<typeof mount>[] = [];

const github: DownForge = {
  forge: 'github',
  label: 'GitHub',
  statusPageUrl: 'https://www.githubstatus.com/',
  errorKind: 'unreachable',
  staleSince: '2026-01-01T06:28:00Z',
};

function draw(first: DownForge[]) {
  const held = new SvelteMap<string, unknown>([
    ['down', first],
    ['earlier', false],
  ]);
  let age = '5m ago';
  let retries = 0;
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(
    mount(UnreachableBanner, {
      target: el,
      props: {
        get down() {
          return held.get('down') as DownForge[];
        },
        get earlier() {
          return held.get('earlier') as boolean;
        },
        ago: () => age,
        onretry: () => {
          retries++;
        },
      },
    }),
  );
  flushSync();
  const banner = () => el.querySelector<HTMLElement>('#unreachable-banner');
  const words = () =>
    el
      .querySelector('.unreachable-banner-text')
      ?.textContent?.replace(/\s+/g, ' ')
      .trim();
  return {
    el,
    banner,
    words,
    retries: () => retries,
    show(down: DownForge[], at = age) {
      age = at;
      held.set('down', down);
      flushSync();
    },
    earlier(on: boolean) {
      held.set('earlier', on);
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

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  setTimezoneSetting('');
});

test('draws nothing while no forge is down', () => {
  const { el } = draw([]);

  expect(el.childElementCount).toBe(0);
});

test('arrives when a forge goes down and leaves when it answers', () => {
  const { show, banner } = draw([]);

  show([github]);
  expect(banner()?.getAttribute('role')).toBe('status');

  show([]);
  expect(banner()).toBeNull();
});

test('writes nothing when a new list says the same', () => {
  const { show, banner } = draw([github]);
  const written = watch(banner() as HTMLElement);

  show([{ ...github }]);

  expect(written()).toEqual([]);
});

// The age counts (#3745). It is in a live=off span, so counting is not read out.
test('counting the age writes inside its own span only', () => {
  const { show, banner } = draw([github]);
  const age = banner()?.querySelector('[aria-live="off"]') as HTMLElement;
  const written = watch(banner() as HTMLElement);

  show([{ ...github }], '6m ago');

  expect(age.textContent).toBe('6m ago');
  const records = written();
  expect(records.length).toBeGreaterThan(0);
  for (const record of records) expect(age.contains(record.target)).toBe(true);
});

test('keeps its element, and Retry its focus, when the words change', () => {
  const { show, banner, words } = draw([github]);
  const first = banner();
  const retry = first?.querySelector('button') as HTMLButtonElement;
  retry.focus();

  show([github, { forge: 'forgejo', label: 'Forgejo' }]);

  expect(words()).toMatch(/^GitHub and Forgejo are unreachable\./);
  expect(banner()).toBe(first);
  expect(document.activeElement).toBe(retry);
});

test('adds the line about marked rows to the sentence, and takes it out', () => {
  const { earlier, banner, words } = draw([github]);
  const first = banner();
  const without = words();

  earlier(true);
  expect(words()).toBe(
    `${without} Rows marked Earlier data may be an earlier answer, and no action can run on them while this lasts.`,
  );
  expect(banner()).toBe(first);

  earlier(false);
  expect(words()).toBe(without);
});

test('Retry asks the page', () => {
  const { banner, retries } = draw([github]);
  const retry = banner()?.querySelector('button') as HTMLButtonElement;

  expect(retry.type).toBe('button');
  retry.click();

  expect(retries()).toBe(1);
});

// The time is read in the saved zone, which can arrive after the banner.
test('a changed time zone redraws the time without a new list', () => {
  setTimezoneSetting('UTC');
  const { words } = draw([github]);
  expect(words()).toContain('UTC');

  setTimezoneSetting('Asia/Tokyo');
  flushSync();

  expect(words()).toContain('GMT+9');
});

// The banner's styles moved with it.
test('is drawn as a sticky box with a 44px Retry', () => {
  const { banner } = draw([github]);
  const box = banner() as HTMLElement;
  const retry = box.querySelector('button') as HTMLElement;
  const link = box.querySelector('a') as HTMLElement;

  expect(getComputedStyle(box).position).toBe('sticky');
  expect(getComputedStyle(box).borderTopStyle).toBe('solid');
  expect(retry.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(getComputedStyle(link).textDecorationLine).toBe('none');
});
