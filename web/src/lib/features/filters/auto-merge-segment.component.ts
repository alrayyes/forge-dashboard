import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import AutoMergeSegment from './AutoMergeSegment.svelte';

// The Auto-merge choice drawn in the filter bar and again in the phone Filters
// sheet. The page finds the buttons by data-am and sets aria-checked itself, so
// what is pinned here is the markup it reads and writes.

const mounted: ReturnType<typeof mount>[] = [];

function draw(props: { sheet?: boolean } = {}) {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(AutoMergeSegment, { target: el, props }));
  flushSync();
  const group = el.querySelector<HTMLElement>('.am-group') as HTMLElement;
  return {
    group,
    buttons: () => [...group.querySelectorAll<HTMLButtonElement>('button')],
  };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('is a pill group of three buttons, Any pressed, named by its visible label', () => {
  const { group, buttons } = draw();

  expect(group.getAttribute('role')).toBe('radiogroup');
  // The same group the Forge, CI, Merge and Review choices are (#5870).
  expect(group.classList.contains('filter-group')).toBe(true);
  expect(group.classList.contains('segment')).toBe(false);
  const label = group.querySelector('.filter-group-label') as HTMLElement;
  expect(label.textContent?.trim()).toBe('Auto-merge');
  expect(group.getAttribute('aria-labelledby')).toBe(label.id);
  expect(group.getAttribute('aria-label')).toBeNull();
  expect(buttons().every((b) => b.classList.contains('filter-pill'))).toBe(
    true,
  );
  expect(buttons().map((b) => b.dataset.am)).toEqual(['any', 'on', 'off']);
  expect(buttons().map((b) => b.textContent?.trim())).toEqual([
    'Any',
    'On 0',
    'Off 0',
  ]);
  expect(buttons().map((b) => b.getAttribute('aria-checked'))).toEqual([
    'true',
    'false',
    'false',
  ]);
  expect(buttons().every((b) => b.type === 'button')).toBe(true);
});

// The name is the text, so it carries the count; the longer words are a tooltip.
test('On and Off say what they set in a tooltip, and are named by their text', () => {
  const { buttons } = draw();

  expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual([
    null,
    null,
    null,
  ]);
  expect(buttons().map((b) => b.title)).toEqual([
    '',
    'Auto-merge on',
    'Auto-merge off',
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
