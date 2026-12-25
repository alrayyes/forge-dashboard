import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import FromSegment from './FromSegment.svelte';

// The From choice drawn in the filter bar and again in the phone Filters
// sheet. The page finds the buttons by data-from and sets aria-checked itself,
// so what is pinned here is the markup it reads and writes.

const mounted: ReturnType<typeof mount>[] = [];

function draw(props: { sheet?: boolean } = {}) {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(FromSegment, { target: el, props }));
  flushSync();
  const group = el.querySelector<HTMLElement>('.from-group') as HTMLElement;
  return {
    group,
    buttons: () => [...group.querySelectorAll<HTMLButtonElement>('button')],
  };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('is a pill group of two buttons, Anyone pressed, named by its visible label', () => {
  const { group, buttons } = draw();

  expect(group.getAttribute('role')).toBe('radiogroup');
  // The same group the Forge, CI, Merge and Review choices are (#5870).
  expect(group.classList.contains('filter-group')).toBe(true);
  expect(group.classList.contains('segment')).toBe(false);
  const label = group.querySelector('.filter-group-label') as HTMLElement;
  expect(label.textContent?.trim()).toBe('From');
  expect(group.getAttribute('aria-labelledby')).toBe(label.id);
  expect(group.getAttribute('aria-label')).toBeNull();
  expect(buttons().every((b) => b.classList.contains('filter-pill'))).toBe(
    true,
  );
  expect(buttons().map((b) => b.dataset.from)).toEqual(['any', 'outside']);
  expect(buttons().map((b) => b.textContent?.trim())).toEqual([
    'Anyone',
    'Outside contributors 0',
  ]);
  expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual([
    null,
    null,
  ]);
  expect(buttons()[1].title).toBe('From outside contributors');
  expect(buttons().map((b) => b.getAttribute('aria-checked'))).toEqual([
    'true',
    'false',
  ]);
});

test('the bar copy and the sheet copy name their labels apart', () => {
  const ids = [draw(), draw({ sheet: true })].map(({ group }) =>
    group.getAttribute('aria-labelledby'),
  );

  expect(new Set(ids).size).toBe(2);
});

test('the copy for the phone sheet is marked sheet-only, the bar copy is not', () => {
  expect(draw().group.classList.contains('sheet-only')).toBe(false);
  expect(draw({ sheet: true }).group.classList.contains('sheet-only')).toBe(
    true,
  );
});
