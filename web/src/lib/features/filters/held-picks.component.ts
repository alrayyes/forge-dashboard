import { flushSync, mount, tick, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import type { HeldPick } from '../../filters.js';
import HeldPicks from './HeldPicks.svelte';

// The note for saved picks the page doesn't offer (#1620), as the page redraws
// it: it hands over the picks still held after each change. The states a reader
// sees are stories.

const mounted: ReturnType<typeof mount>[] = [];

const author: HeldPick = {
  group: 'shared',
  key: 'author',
  name: 'author',
  text: 'ryan',
};
const label: HeldPick = {
  group: 'shared',
  key: 'label',
  name: 'label',
  text: 'bug',
};

function draw(first: HeldPick[], room: HeldPick[] = []) {
  const held = new SvelteMap<string, HeldPick[]>([['picks', first]]);
  const cleared: HeldPick[] = [];
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(
    mount(HeldPicks, {
      target: el,
      props: {
        get picks() {
          return held.get('picks') ?? [];
        },
        room,
        onclear(pick: HeldPick) {
          cleared.push(pick);
          held.set(
            'picks',
            (held.get('picks') ?? []).filter((p) => p !== pick),
          );
        },
      },
    }),
  );
  flushSync();
  const box = () => el.querySelector<HTMLElement>('#held-picks') as HTMLElement;
  return {
    el,
    box,
    cleared,
    lines: () => [...el.querySelectorAll<HTMLElement>('.held-pick')],
    show(picks: HeldPick[]) {
      held.set('picks', picks);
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
});

test('is a quiet status that is in the page before it has a line', () => {
  const { box, lines } = draw([]);

  expect(box().getAttribute('role')).toBe('status');
  expect(box().getAttribute('tabindex')).toBe('-1');
  expect(lines()).toHaveLength(0);
  expect(getComputedStyle(box()).marginBottom).toBe('0px');
});

test('says each held pick, with a Clear that names what it removes', () => {
  const { lines } = draw([author, label]);

  expect(
    lines().map((line) => line.querySelector('span')?.textContent),
  ).toEqual([
    'Saved author "ryan" is not on this page.',
    'Saved label "bug" is not on this page.',
  ]);
  const button = lines()[0].querySelector('button') as HTMLButtonElement;
  expect(button.type).toBe('button');
  expect(button.textContent).toBe('Clear');
  expect(button.getAttribute('aria-label')).toBe('Clear saved author "ryan"');
});

// So that a screen reader isn't handed the other lines again.
test('clearing one pick leaves the other line untouched', () => {
  const { el, lines, show } = draw([author, label]);
  const kept = lines()[1];
  const written = watch(el);

  show([label]);

  expect(lines()).toEqual([kept]);
  for (const record of written())
    expect(kept.contains(record.target)).toBe(false);
});

// Keyed by its group and key, so the line that stays is the same element and a
// reader's focus inside it isn't lost.
test('clearing the first pick keeps the second line as the same element', () => {
  const { lines, show } = draw([author, label]);
  const [gone, kept] = lines();

  show([label]);

  expect(lines()).toHaveLength(1);
  expect(lines()[0]).toBe(kept);
  expect(gone.isConnected).toBe(false);
});

test('writes nothing when a new list says the same', () => {
  const { el, lines, show } = draw([author]);
  const first = lines()[0];
  const written = watch(el);

  show([{ ...author }]);

  expect(written()).toEqual([]);
  expect(lines()[0]).toBe(first);
});

test('the Clear button hands its pick to the page', () => {
  const { lines, cleared } = draw([label]);

  lines()[0].querySelector('button')?.click();

  expect(cleared).toEqual([label]);
});

test('focus goes to the next Clear after one is used', async () => {
  const { lines } = draw([author, label]);
  const first = lines()[0].querySelector('button') as HTMLButtonElement;
  first.focus();

  first.click();

  await vi.waitFor(() =>
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Clear saved label "bug"',
    ),
  );
  expect(document.activeElement).toBe(lines()[0].querySelector('button'));
});

// One note through both steps: the Clear that took the focus is the one used.
test('after a Clear, focus moves to the next Clear button, then to the note', async () => {
  const { lines, box } = draw([author, label]);

  lines()[0].querySelector('button')?.click();

  await vi.waitFor(() =>
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Clear saved label "bug"',
    ),
  );
  expect(lines()).toHaveLength(1);

  (document.activeElement as HTMLButtonElement).click();

  await vi.waitFor(() => expect(document.activeElement).toBe(box()));
  expect(lines()).toHaveLength(0);
});

test('focus goes to the note itself after the last Clear', async () => {
  const { lines, box } = draw([label]);
  const button = lines()[0].querySelector('button') as HTMLButtonElement;
  button.focus();

  button.click();

  await vi.waitFor(() => expect(document.activeElement).toBe(box()));
});

test('does not take the focus when a pick goes by other means', async () => {
  const { show } = draw([author]);
  const other = document.body.appendChild(document.createElement('button'));
  other.focus();

  show([]);
  await tick();

  expect(document.activeElement).toBe(other);
});

// A pick that may be held takes its line's room before it is said (#9019).
test('keeps the room of a line unseen, unread and unreachable', () => {
  const { box, lines, show } = draw([], [author]);
  const [room] = lines();
  const height = box().getBoundingClientRect().height;

  expect(getComputedStyle(room).visibility).toBe('hidden');
  expect(room.getAttribute('aria-hidden')).toBe('true');
  expect(room.inert).toBe(true);

  show([author]);

  expect(lines()).toHaveLength(1);
  expect(getComputedStyle(lines()[0]).visibility).toBe('visible');
  expect(box().getBoundingClientRect().height).toBe(height);
});

test('passes the room by when focus moves on after a Clear', async () => {
  const { lines, box } = draw([label], [author]);
  const button = lines()[0].querySelector('button') as HTMLButtonElement;
  button.focus();

  button.click();

  await vi.waitFor(() => expect(document.activeElement).toBe(box()));
});

// The note's styles moved with it.
test('is drawn as a quiet line under the bar with a 44px Clear', () => {
  const { box, lines } = draw([label]);
  const line = getComputedStyle(lines()[0]);
  const clear = getComputedStyle(
    lines()[0].querySelector('button') as HTMLElement,
  );

  expect(getComputedStyle(box()).marginBottom).toBe('14px');
  expect(line.display).toBe('grid');
  expect(clear.minHeight).toBe('44px');
  expect(clear.minWidth).toBe('44px');
  expect(clear.whiteSpace).toBe('nowrap');
});

// A hand-edited saved copy can hold anything.
test('a 300-character value does not push the page sideways', async () => {
  const { innerWidth, innerHeight } = window;
  await page.viewport(360, 740);
  try {
    const { box, lines } = draw([{ ...author, text: 'a'.repeat(300) }]);

    const clear = lines()[0].querySelector('button') as HTMLButtonElement;
    expect(clear.checkVisibility({ visibilityProperty: true })).toBe(true);
    expect(box().textContent).toContain('…');
    const root = document.documentElement;
    expect(root.scrollWidth - root.clientWidth).toBeLessThanOrEqual(0);
    const rect = clear.getBoundingClientRect();
    expect(rect.width).toBeGreaterThan(0);
    expect(rect.right).toBeLessThanOrEqual(360);
  } finally {
    await page.viewport(innerWidth, innerHeight);
  }
});
