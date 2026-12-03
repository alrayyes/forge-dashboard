import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import AutoMergeSegment from './AutoMergeSegment.svelte';

// The Auto-merge choice drawn in the filter bar and again in the phone Filters
// sheet. The page finds the buttons by data-am and sets aria-pressed itself, so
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

test('is a labelled group of three buttons, Any pressed', () => {
  const { group, buttons } = draw();

  expect(group.getAttribute('role')).toBe('group');
  expect(group.getAttribute('aria-label')).toBe('Auto-merge');
  expect(group.classList.contains('segment')).toBe(true);
  expect(group.querySelector('.am-label')?.getAttribute('aria-hidden')).toBe(
    'true',
  );
  expect(buttons().map((b) => b.dataset.am)).toEqual(['any', 'on', 'off']);
  expect(buttons().map((b) => b.textContent?.trim())).toEqual([
    'Any',
    'On',
    'Off',
  ]);
  expect(buttons().map((b) => b.getAttribute('aria-pressed'))).toEqual([
    'true',
    'false',
    'false',
  ]);
  expect(buttons().every((b) => b.type === 'button')).toBe(true);
});

test('On and Off say what they set, Any is named by its text', () => {
  const { buttons } = draw();

  expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual([
    null,
    'Auto-merge on',
    'Auto-merge off',
  ]);
});

test('the copy for the phone sheet is marked sheet-only, the bar copy is not', () => {
  expect(draw().group.classList.contains('sheet-only')).toBe(false);
  expect(draw({ sheet: true }).group.classList.contains('sheet-only')).toBe(
    true,
  );
});
