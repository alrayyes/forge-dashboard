import { flushSync, mount, unmount } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import ActiveFilters from './ActiveFilters.svelte';
import type { FilterChip } from './active-filters.js';

// The phone's chips for what is filtered (#828), as the page redraws them.

const mounted: ReturnType<typeof mount>[] = [];

function draw(first: FilterChip[]) {
  const shown = new SvelteMap<string, FilterChip[]>([['chips', first]]);
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(
    mount(ActiveFilters, {
      target: el,
      props: {
        get chips() {
          return shown.get('chips') ?? [];
        },
      },
    }),
  );
  flushSync();
  return {
    group: () => el.querySelector('#active-filters') as HTMLElement,
    buttons: () => [...el.querySelectorAll<HTMLButtonElement>('.filter-chip')],
    show(chips: FilterChip[]) {
      shown.set('chips', chips);
      flushSync();
    },
  };
}

const chip = (label: string, clear = () => {}): FilterChip => ({
  label,
  clear,
});

afterEach(async () => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
  await page.viewport(1280, 720);
});

test('is a named group, hidden while nothing is filtered', () => {
  const { group, buttons } = draw([]);

  expect(group().getAttribute('role')).toBe('group');
  expect(group().getAttribute('aria-label')).toBe('Active filters');
  expect(group().hidden).toBe(true);
  expect(buttons()).toHaveLength(0);
});

test('each chip is a button that says what it removes', () => {
  const { group, buttons } = draw([chip('Label bug')]);
  const [button] = buttons();

  expect(group().hidden).toBe(false);
  expect(button.type).toBe('button');
  expect(button.getAttribute('aria-label')).toBe('Remove filter: Label bug');
  expect(button.querySelector('.filter-chip-label')?.textContent).toBe(
    'Label bug',
  );
  const cross = button.querySelector('.filter-chip-x');
  expect(cross?.textContent).toBe('×');
  expect(cross?.getAttribute('aria-hidden')).toBe('true');
  expect(button.querySelector('.pick-image')).toBeNull();
});

test('a repo chip leads with its picture', () => {
  const { buttons } = draw([
    {
      ...chip('Repo api'),
      choice: { value: 'acme:a/api', text: 'api', imageKind: 'logo' },
    },
  ]);
  const first = buttons()[0].firstElementChild as HTMLElement;

  expect(first.classList.contains('pick-logo')).toBe(true);
  expect(first.textContent).toBe('A');
  expect(buttons()[0].querySelectorAll('.pick-image')).toHaveLength(1);
});

test('pressing a chip runs the newest clear it was given', () => {
  const cleared: string[] = [];
  const { buttons, show } = draw([
    chip('Label bug', () => cleared.push('old')),
  ]);

  show([chip('Label bug', () => cleared.push('new'))]);
  buttons()[0].click();

  expect(cleared).toEqual(['new']);
});

test('a chip that stays keeps its element and the focus', async () => {
  // Only a phone draws the chips, and only a drawn button takes the focus.
  await page.viewport(390, 800);
  const { buttons, show } = draw([chip('Label bug')]);
  const kept = buttons()[0];
  kept.focus();

  show([chip('Label bug'), chip('Drafts shown')]);

  expect(buttons()[0]).toBe(kept);
  expect(document.activeElement).toBe(kept);
});

test('two chips that read the same are both drawn', () => {
  const { buttons } = draw([chip('Author a'), chip('Author a')]);

  expect(buttons()).toHaveLength(2);
});

test('is a scrolling row of 44px chips on a phone, and gone on a desktop', async () => {
  const { group, buttons } = draw([chip('Label bug')]);
  await page.viewport(1280, 720);
  expect(getComputedStyle(group()).display).toBe('none');

  await page.viewport(390, 800);

  expect(getComputedStyle(group()).display).toBe('flex');
  expect(getComputedStyle(group()).overflowX).toBe('auto');
  expect(getComputedStyle(buttons()[0]).minHeight).toBe('44px');
  expect(getComputedStyle(buttons()[0]).borderRadius).toBe('999px');
});
