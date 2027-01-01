import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import NeedsYouLink from './NeedsYouLink.svelte';
import '../../style.css';

// The bell next to the avatar (#8875). Every state has a name that says it, and
// none that was not read looks like "nothing needs you".

const mounted: ReturnType<typeof mount>[] = [];

afterEach(async () => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  await page.viewport(1280, 800);
});

type Props = {
  count?: { total: number; urgent: number; unread: 'leaked-secrets'[] };
  failed?: boolean;
  current?: boolean;
};

function draw(props: Props = {}) {
  const header = document.body.appendChild(document.createElement('header'));
  mounted.push(mount(NeedsYouLink, { target: header, props }));
  flushSync();
  const link = header.querySelector('a') as HTMLAnchorElement;
  return {
    link,
    name: link.getAttribute('aria-label'),
    number: link.querySelector('.nav-total')?.textContent?.trim(),
    pending: link.querySelector('.nav-pending') !== null,
  };
}

const count = (total: number, urgent: number, unread = false) => ({
  total,
  urgent,
  unread: unread ? (['leaked-secrets'] as const).slice() : [],
});

test('it links to the Needs you page and says how many, and how urgent', async () => {
  const { link, name, number } = draw({ count: count(7, 4) });

  expect(link.getAttribute('href')).toBe('/needs-you.html');
  expect(name).toBe('Needs you: 7, 4 urgent');
  expect(number).toBe('7');
  expect(link.classList.contains('urgent')).toBe(true);
  expect(link.hasAttribute('aria-current')).toBe(false);
  expect((await axe.run(link)).violations).toEqual([]);
});

test('only people waiting is a warning, not urgent', () => {
  const { link, name } = draw({ count: count(3, 0) });

  expect(name).toBe('Needs you: 3');
  expect(link.classList.contains('urgent')).toBe(false);
  expect(link.classList.contains('people')).toBe(true);
});

test('nothing waiting draws no number', () => {
  const { name, number } = draw({ count: count(0, 0) });

  expect(name).toBe('Needs you: nothing right now');
  expect(number).toBeUndefined();
});

test('before the count is known it shows the pending dash', () => {
  const { name, number, pending } = draw();

  expect(name).toBe('Needs you');
  expect(number).toBe('–');
  expect(pending).toBe(true);
});

test('a count that could not be read is a question mark', () => {
  const { name, number } = draw({ failed: true });

  expect(name).toBe('Needs you: couldn’t be checked');
  expect(number).toBe('?');
});

test('no known line with a list unread is not "nothing"', () => {
  const { name, number } = draw({ count: count(0, 0, true) });

  expect(name).toBe('Needs you: couldn’t be checked');
  expect(number).toBe('?');
});

test('an old "nothing" followed by a failed read is not "nothing"', () => {
  const { name, number } = draw({ count: count(0, 0), failed: true });

  expect(name).toBe('Needs you: couldn’t be checked');
  expect(number).toBe('?');
});

test('known lines with a list unread say some were not checked', () => {
  const { name, number } = draw({ count: count(6, 4, true) });

  expect(name).toBe('Needs you: 6, 4 urgent, some not checked');
  expect(number).toBe('6');
});

test('more than 99 is cut', () => {
  const { name, number } = draw({ count: count(120, 1) });

  expect(number).toBe('99+');
  expect(name).toBe('Needs you: 120, 1 urgent');
});

test('on its own page it is the current one', () => {
  const { link } = draw({ count: count(1, 1), current: true });

  expect(link.getAttribute('aria-current')).toBe('page');
});

test.each([390, 800, 1280])(
  'at %i pixels it is at least a full target',
  async (width) => {
    await page.viewport(width, 800);
    const { link } = draw({ count: count(7, 4) });
    const box = link.getBoundingClientRect();
    const least = width <= 760 ? 44 : 24;

    expect(box.width).toBeGreaterThanOrEqual(least);
    expect(box.height).toBeGreaterThanOrEqual(least);
  },
);
