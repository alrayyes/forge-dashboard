import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createFilterBar, type FilterBarPage } from './filter-bar.js';
import TitleSearch from './TitleSearch.svelte';

// The search box and the word "Search" beside it on a wide screen are siblings,
// so whatever hides the box has to hide the word too (#5896).

const mounted: ReturnType<typeof mount>[] = [];

afterEach(() => {
  for (const part of mounted.splice(0)) void unmount(part);
  document.body.replaceChildren();
});

function drawSearch() {
  const el = document.body.appendChild(document.createElement('div'));
  mounted.push(mount(TitleSearch, { target: el }));
  flushSync();
  return {
    label: el.querySelector<HTMLElement>('.bar-label') as HTMLElement,
    wrap: el.querySelector<HTMLElement>('.search-wrap') as HTMLElement,
  };
}

function barOver(titles: { count: number }) {
  return createFilterBar({
    sharedState: { shared: {}, pr: {}, issue: {}, view: {} },
    pulls: () => false,
    settings: () => ({
      settingsHideDependencyDashboard: false,
      settingsIgnoreTitles: false,
    }),
    listKnown: () => true,
    rowsOnScreen: () => 2,
    titlePool: () => Array.from({ length: titles.count }),
    visibleCount: () => titles.count,
    visibleRows: () => [],
    draftsButton: null,
  } as unknown as FilterBarPage);
}

test('hides the Search label with the box, and brings both back', () => {
  const { label, wrap } = drawSearch();
  const titles = { count: 1 };
  const bar = barOver(titles);

  bar.syncFilterBar();

  expect(wrap.hidden).toBe(true);
  expect(label.hidden).toBe(true);

  titles.count = 2;
  bar.syncFilterBar();

  expect(wrap.hidden).toBe(false);
  expect(label.hidden).toBe(false);
});
