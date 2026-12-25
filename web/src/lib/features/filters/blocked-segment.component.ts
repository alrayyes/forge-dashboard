import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import BlockedSegment from './BlockedSegment.svelte';

// The Blocked choice drawn in the filter bar and again in the phone Filters
// sheet. The page finds the buttons by data-blocked and sets aria-checked itself,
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

  expect(group.getAttribute('role')).toBe('radiogroup');
  expect(group.classList.contains('filter-group')).toBe(true);
  expect(group.classList.contains('segment')).toBe(false);
  expect(group.querySelector('.am-label')).toBeNull();
  const label = document.getElementById(
    group.getAttribute('aria-labelledby') ?? '',
  );
  expect(label?.textContent?.trim()).toBe('Blocked');
  expect(buttons().map((b) => b.dataset.blocked)).toEqual([
    'any',
    'can-start',
    'blocked',
  ]);
  expect(buttons().map((b) => b.textContent?.trim())).toEqual([
    'Any',
    'Can start 0',
    'Blocked 0',
  ]);
  expect(buttons().map((b) => b.getAttribute('aria-label'))).toEqual([
    null,
    null,
    null,
  ]);
  expect(buttons().map((b) => b.title)).toEqual([
    '',
    'Can start, nothing open blocks it',
    'Blocked, something open blocks it',
  ]);
  expect(buttons().map((b) => b.getAttribute('aria-checked'))).toEqual([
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

test('the bar and the sheet copies get distinct label ids', () => {
  const bar = draw().group.getAttribute('aria-labelledby');
  const sheet = draw({ sheet: true }).group.getAttribute('aria-labelledby');
  expect(bar).not.toBeNull();
  expect(sheet).not.toBe(bar);
});
