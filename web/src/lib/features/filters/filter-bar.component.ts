import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test } from 'vitest';
import { createFilterBar, type FilterBarPage } from './filter-bar.js';
import TitleSearch from './TitleSearch.svelte';

// The search box and the word "Search" beside it are drawn however short the
// list is (#6171).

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

function barOver(count: number) {
  return createFilterBar({
    sharedState: { shared: {}, pr: {}, issue: {}, view: {} },
    pulls: () => false,
    settings: () => ({
      settingsHideDependencyDashboard: false,
      settingsIgnoreTitles: false,
    }),
    listKnown: () => true,
    visibleCount: () => count,
    visibleRows: () => [],
  } as unknown as FilterBarPage);
}

test('draws the Search box and its label over one row', () => {
  const { label, wrap } = drawSearch();

  barOver(1).syncFilterBar();

  expect(wrap.hidden).toBe(false);
  expect(label.hidden).toBe(false);
});
