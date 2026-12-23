import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import RefsSegment from './RefsSegment.svelte';

// The Refs choice drawn in the filter bar and again in the phone Filters
// sheet. The page finds the buttons by data-ref and sets aria-checked itself,
// so what is pinned here is the markup it reads and writes.

const mounted: ReturnType<typeof mount>[] = [];

function draw(props: { pulls: boolean; sheet?: boolean }) {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(RefsSegment, { target: el, props }));
  flushSync();
  const group = el.querySelector<HTMLElement>('.refs-group') as HTMLElement;
  return {
    group,
    buttons: () => [...group.querySelectorAll<HTMLButtonElement>('button')],
  };
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('on pull requests it is a pill group of Any, Has issue and No issue, named by its label', () => {
  const { group, buttons } = draw({ pulls: true });

  expect(group.getAttribute('role')).toBe('radiogroup');
  expect(group.classList.contains('filter-group')).toBe(true);
  expect(group.classList.contains('segment')).toBe(false);
  const label = group.querySelector('.filter-group-label') as HTMLElement;
  expect(label.textContent?.trim()).toBe('Refs issue');
  expect(group.getAttribute('aria-labelledby')).toBe(label.id);
  expect(buttons().every((b) => b.classList.contains('filter-pill'))).toBe(
    true,
  );
  expect(buttons().map((b) => b.dataset.ref)).toEqual(['any', 'yes', 'no']);
  expect(buttons().map((b) => b.textContent?.trim())).toEqual([
    'Any',
    'Has issue',
    'No issue',
  ]);
  expect(buttons().map((b) => b.getAttribute('aria-checked'))).toEqual([
    'true',
    'false',
    'false',
  ]);
});

test('on issues it asks about pull requests instead', () => {
  const { group, buttons } = draw({ pulls: false });

  expect(group.querySelector('.filter-group-label')?.textContent?.trim()).toBe(
    'Refs PR',
  );
  expect(buttons().map((b) => b.textContent?.trim())).toEqual([
    'Any',
    'Has PR',
    'No PR',
  ]);
});

test('Has and No say what they set in their name and title, Any is named by its text', () => {
  const { buttons } = draw({ pulls: true });

  expect(buttons()[0]?.getAttribute('aria-label')).toBeNull();
  expect(buttons()[1]?.getAttribute('aria-label')).toMatch(/^Has issue, /);
  expect(buttons()[1]?.title).not.toBe('');
  expect(buttons()[2]?.getAttribute('aria-label')).toMatch(/^No issue, /);
});

test('the bar copy and the sheet copy name their labels apart', () => {
  const ids = [draw({ pulls: true }), draw({ pulls: true, sheet: true })].map(
    ({ group }) => group.getAttribute('aria-labelledby'),
  );

  expect(new Set(ids).size).toBe(2);
});

test('the copy for the phone sheet is marked sheet-only, the bar copy is not', () => {
  expect(draw({ pulls: true }).group.classList.contains('sheet-only')).toBe(
    false,
  );
  expect(
    draw({ pulls: true, sheet: true }).group.classList.contains('sheet-only'),
  ).toBe(true);
});
