/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { boardHoldsPage } from './board-holds-page';

// What the page tells the board holds. Moved out of Dashboard.svelte's
// startDashboard (#6994).

function setup() {
  const s = {
    view: 'pulls',
    details: null as { isOpen: () => boolean } | null,
    paused: false,
    title: '',
    changed: false,
    merge: {} as Record<string, never>,
  };
  const calls: string[] = [];
  const page = boardHoldsPage({
    view: () => s.view,
    states: () => ({
      merge: s.merge,
      close: {},
      updateBranch: {},
      dependabot: {},
      renovateRebase: {},
      cancelRenovateRebase: {},
      autoMerge: {},
      cancelAutoMerge: {},
    }),
    details: () => s.details,
    paused: () => s.paused,
    reconcile: {
      pulls: () => !!calls.push('pulls'),
      issues: () => !!calls.push('issues'),
    },
    titleFilter: () => s.title,
    suggestTitles: () => calls.push('suggest'),
    updateChoices: (typing) => {
      calls.push(`choices:${typing}`);
      return s.changed;
    },
    renderBoth: () => calls.push('render'),
    dialog: {
      key: () => 'k',
      closedKey: () => undefined,
      keyOf: (item: { id: string }) => item.id,
      gone: () => {},
      follow: () => {},
    },
  });
  return { s, page, calls };
}

test('no details dialog means it is not open', () => {
  const { s, page } = setup();
  expect(page.detailsOpen()).toBe(false);
  s.details = { isOpen: () => true };
  expect(page.detailsOpen()).toBe(true);
});

test('the title filter is read when asked, after construction', () => {
  const { s, page } = setup();
  expect(page.titleFilterSet()).toBe(false);
  s.title = 'fix';
  expect(page.titleFilterSet()).toBe(true);
});

test('view and pause are read when asked, after construction', () => {
  const { s, page } = setup();
  s.view = 'issues';
  s.paused = true;
  expect(page.view()).toBe('issues');
  expect(page.paused()).toBe(true);
});

test('the row states are the holding list, read when asked', () => {
  const { page } = setup();
  const first = page.rowStates();
  expect(first).toHaveLength(8);
  expect(page.rowStates()).not.toBe(first);
});

test('the boards redraw only when a pick was dropped', () => {
  const { s, page, calls } = setup();
  page.rebuildChoices(true);
  expect(calls).toEqual(['choices:true']);
  s.changed = true;
  page.rebuildChoices(false);
  expect(calls).toEqual(['choices:true', 'choices:false', 'render']);
});

test('reconcile and suggest pass through', () => {
  const { page, calls } = setup();
  page.reconcile.pulls();
  page.reconcile.issues();
  page.suggestTitles();
  expect(calls).toEqual(['pulls', 'issues', 'suggest']);
});
