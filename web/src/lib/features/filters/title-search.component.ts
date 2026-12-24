import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { MAX_TITLE } from './persistence.js';
import TitleSearch from './TitleSearch.svelte';

// The title search in the filter bar. The page finds the box, its clear button
// and the choices list by id and fills and wires them itself, so what is pinned
// here is the markup it reads and writes.

const mounted: ReturnType<typeof mount>[] = [];

function draw() {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(TitleSearch, { target: el }));
  flushSync();
  return el;
}

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

test('is a text box the page finds by id and data-col', () => {
  const el = draw();
  const input = el.querySelector<HTMLInputElement>('#title-filter');

  expect(input?.type).toBe('text');
  expect(input?.classList.contains('col-filter')).toBe(true);
  expect(input?.dataset.col).toBe('title');
  expect(input?.maxLength).toBe(MAX_TITLE);
  expect(input?.placeholder).toBe('Title or #number');
  expect(input?.getAttribute('aria-label')).toBe('Filter by title');
  expect(input?.getAttribute('aria-keyshortcuts')).toBe('/');
  expect(input?.getAttribute('autocomplete')).toBe('off');
});

test('where rows link issues it says it takes an issue number', () => {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(TitleSearch, { target: el, props: { view: 'bots' } }));
  flushSync();
  const input = el.querySelector<HTMLInputElement>('#title-filter');

  expect(input?.placeholder).toBe('Title, #PR or #issue');
  expect(input?.getAttribute('aria-label')).toBe('Filter by title');
});

test('on the Issues page it says it searches milestones too', () => {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(TitleSearch, { target: el, props: { view: 'issues' } }));
  flushSync();
  const input = el.querySelector<HTMLInputElement>('#title-filter');

  expect(input?.placeholder).toBe('Title, milestone or #number');
  expect(input?.getAttribute('aria-label')).toBe(
    'Filter by title or milestone',
  );
});

test('offers its choices from the shared list, which starts empty', () => {
  const el = draw();
  const input = el.querySelector('#title-filter') as HTMLInputElement;
  const list = el.querySelector('datalist');

  expect(input.getAttribute('list')).toBe('shared-title-options');
  expect(list?.id).toBe('shared-title-options');
  expect(list?.children.length).toBe(0);
});

test('hints the slash key without a reader hearing it', () => {
  const hint = draw().querySelector('kbd.search-hint');

  expect(hint?.textContent).toBe('/');
  expect(hint?.getAttribute('aria-hidden')).toBe('true');
});

test('has a clear button that names the box it clears', () => {
  const clear = draw().querySelector<HTMLButtonElement>('#title-filter-clear');

  expect(clear?.type).toBe('button');
  expect(clear?.classList.contains('search-clear')).toBe(true);
  expect(clear?.getAttribute('aria-label')).toBe('Clear title filter');
  expect(clear?.getAttribute('aria-controls')).toBe('title-filter');
  expect(clear?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});

test('wraps the box, hint and button in one search-wrap', () => {
  const wrap = draw().querySelector('span.search-wrap');

  expect(
    [...(wrap?.children ?? [])].map((c) => c.tagName.toLowerCase()),
  ).toEqual(['input', 'kbd', 'button']);
});
