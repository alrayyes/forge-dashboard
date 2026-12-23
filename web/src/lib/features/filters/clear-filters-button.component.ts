import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import ClearFiltersButton from './ClearFiltersButton.svelte';

// The one way back from a filter (#8338): the bar, the sheet and the audit log
// draw this, so it reads the same everywhere. Size and focus come from the
// class the caller gives it.

const mounted: ReturnType<typeof mount>[] = [];

function draw(props: Record<string, unknown> = {}) {
  const target = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(ClearFiltersButton, { target, props }));
  flushSync();
  return target.querySelector('button') as HTMLButtonElement;
}

afterEach(() => {
  for (const m of mounted.splice(0)) unmount(m);
  document.body.replaceChildren();
});

test('reads "Clear filters" and is a plain button', () => {
  const button = draw();
  expect(button.textContent?.trim()).toBe('Clear filters');
  expect(button.type).toBe('button');
  expect(button.className).toBe('clear-filters');
});

test('takes the sheet class and id, and stays disabled when told to', () => {
  const button = draw({
    class: 'filter-sheet-clear',
    id: 'filter-sheet-clear',
    disabled: true,
  });
  expect(button.textContent?.trim()).toBe('Clear filters');
  expect(button.className).toBe('filter-sheet-clear');
  expect(button.id).toBe('filter-sheet-clear');
  expect(button.disabled).toBe(true);
});

test('hands the press to the page', () => {
  const onclick = vi.fn();
  draw({ onclick }).click();
  expect(onclick).toHaveBeenCalledOnce();
});
