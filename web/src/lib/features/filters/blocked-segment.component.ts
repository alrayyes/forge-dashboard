import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import BlockedSegment from './BlockedSegment.svelte';

// The Blocked choice drawn in the filter bar and again in the phone Filters
// sheet. The page finds the buttons by data-blocked and sets aria-pressed itself,
// so what is pinned here is the markup it reads and writes.

const mounted: ReturnType<typeof mount>[] = [];

function draw(props: { sheet?: boolean; issues?: boolean } = {}) {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(BlockedSegment, { target: el, props }));
  flushSync();
  const group = el.querySelector<HTMLElement>('.blocked-group') as HTMLElement;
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
  expect(group.getAttribute('aria-label')).toBe('Blocked');
  expect(group.classList.contains('segment')).toBe(true);
  expect(buttons().map((b) => b.dataset.blocked)).toEqual([
    'any',
    'can-start',
    'blocked',
  ]);
  expect(buttons().map((b) => b.textContent?.trim())).toEqual([
    'Any',
    'Can start',
    'Blocked',
  ]);
  expect(buttons().map((b) => b.getAttribute('aria-pressed'))).toEqual([
    'true',
    'false',
    'false',
  ]);
});

test('the copy for the phone sheet is marked sheet-only, the bar copy is not', () => {
  expect(draw().group.classList.contains('sheet-only')).toBe(false);
  expect(draw({ sheet: true }).group.classList.contains('sheet-only')).toBe(
    true,
  );
});

test('another page than Issues draws nothing', () => {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(BlockedSegment, { target: el, props: { issues: false } }));
  flushSync();
  expect(el.querySelector('.blocked-group')).toBeNull();
});
