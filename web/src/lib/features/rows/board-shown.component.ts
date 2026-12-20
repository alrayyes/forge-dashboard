import { afterEach, expect, test } from 'vitest';
import type { BoardItem } from './board-draw.js';
import { createBoardShown } from './board-shown.js';

// What the page shows about a list once it is drawn. Moved out of
// Dashboard.svelte's startDashboard (#6994), behaviour unchanged.

let root: HTMLElement;
afterEach(() => root?.remove());

function setup(pullsView: boolean) {
  root = document.body.appendChild(document.createElement('div'));
  root.innerHTML = `
    <div id="pr-empty" hidden></div>
    <span id="pr-count"></span>
    <span id="issue-count"></span>`;
  const calls: string[] = [];
  const noResults: boolean[] = [];
  const shown = createBoardShown({
    pullsView: () => pullsView,
    view: () => 'pulls',
    setVisible: (rows) => calls.push(`visible:${rows.length}`),
    setBulkRows: (rows) => calls.push(`bulk:${rows.length}`),
    refilterHidden: () => calls.push('refilter'),
    foldsDrawn: () => calls.push('foldsDrawn'),
    foldsWatch: (view, isPR, _c, items) =>
      calls.push(`watch:${view}:${isPR}:${items.length}`),
    updateBulkButtons: () => calls.push('bulkButtons'),
    renderResultBar: (v, t) => calls.push(`bar:${v}/${t}`),
  });
  const drawn = (isPR: boolean, items: number, visible: number) => ({
    isPR,
    idPrefix: isPR ? 'pr' : 'issue',
    container: root,
    items: Array.from({ length: items }, () => ({}) as BoardItem),
    visible: Array.from({ length: visible }, () => ({}) as BoardItem),
  });
  return { shown, calls, noResults, drawn };
}

test('the shown view updates rows, folds, bulk buttons and the result bar', () => {
  const { shown, calls, noResults, drawn } = setup(true);
  shown(drawn(true, 4, 2), (n) => noResults.push(n), 'pr-empty');
  expect(calls).toEqual([
    'visible:2',
    'bulk:2',
    'refilter',
    'foldsDrawn',
    'watch:pulls:true:4',
    'bulkButtons',
    'bar:2/4',
  ]);
  expect(noResults).toEqual([false]);
  expect(document.getElementById('pr-empty')?.hidden).toBe(true);
});

test('a list the page is not on only sets its empty and no-results state', () => {
  const { shown, calls, noResults, drawn } = setup(false);
  shown(drawn(true, 0, 0), (n) => noResults.push(n), 'pr-empty');
  expect(calls).toEqual([]);
  expect(noResults).toEqual([false]);
  expect(document.getElementById('pr-empty')?.hidden).toBe(false);
});

test('every row filtered out reads as no results, not an empty list', () => {
  const { shown, noResults, drawn } = setup(true);
  shown(drawn(true, 3, 0), (n) => noResults.push(n), 'pr-empty');
  expect(noResults).toEqual([true]);
});

test('only the issues board draws its header count', () => {
  const { shown, drawn } = setup(false);
  shown(drawn(false, 3, 1), () => {}, 'pr-empty');
  expect(document.getElementById('issue-count')?.textContent).toBe(
    'Showing 1 of 3',
  );
  expect(document.getElementById('pr-count')?.textContent).toBe('');
});
