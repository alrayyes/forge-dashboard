import { afterEach, expect, test } from 'vitest';
import { createBoardHolds } from './board-holds.js';

// What holds a list update back (#6989), against a real document.

function holds(over: { detailsOpen?: boolean; paused?: boolean } = {}) {
  const followed: unknown[] = [];
  const gone: boolean[] = [];
  const offered: string[] = [];
  const settled: string[] = [];
  const state = {
    paused: over.paused ?? false,
    view: 'pulls',
    dialogKey: null as null | string,
    closedKey: undefined as string | undefined,
  };
  const rows: Record<string, { phase: string }> = {};
  const made = createBoardHolds({
    view: () => state.view,
    rowStates: () => [rows],
    detailsOpen: () => over.detailsOpen ?? false,
    paused: () => state.paused,
    reconcile: {
      pulls: () => settled.push('pulls') > 0,
      issues: () => settled.push('issues') > 0,
    },
    titleFilterSet: () => false,
    suggestTitles: () => offered.push('suggest'),
    rebuildChoices: () => offered.push('rebuild'),
    dialog: {
      key: () => state.dialogKey,
      closedKey: () => state.closedKey,
      keyOf: (item: { id: string }) => item.id,
      gone: (value: boolean) => gone.push(value),
      follow: (item) => followed.push(item),
    },
  });
  return { made, rows, state, followed, gone, offered, settled };
}

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.innerHTML = '';
});

test('a row action in flight freezes the board', () => {
  const { made, rows } = holds();
  stop = () => made.pointer.stop();
  expect(made.freezes()).toBe(false);
  rows.one = { phase: 'merging' };
  expect(made.freezes()).toBe(true);
});

test('an open dialog freezes the board, the details dialog does not', () => {
  document.body.innerHTML = '<dialog open></dialog>';
  const other = holds();
  const details = holds({ detailsOpen: true });
  stop = () => {
    other.made.pointer.stop();
    details.made.pointer.stop();
  };
  expect(other.made.freezes()).toBe(true);
  expect(details.made.freezes()).toBe(false);
});

test('the issue list is held while a row has focus or updates are paused', () => {
  document.body.innerHTML = '<ul id="issue-rows"><li tabindex="0"></li></ul>';
  const { made, state } = holds();
  stop = () => made.pointer.stop();
  expect(made.issuesHeld()).toBe(false);
  document.querySelector('li')?.focus();
  expect(made.issuesHeld()).toBe(true);
  (document.activeElement as HTMLElement).blur();
  state.paused = true;
  expect(made.issuesHeld()).toBe(true);
});

test('the pull request list is held while a control in it has focus', () => {
  document.body.innerHTML =
    '<div id="pr-rows"><button>Open</button></div><button id="out">Out</button>';
  const { made } = holds();
  stop = () => made.pointer.stop();
  expect(made.pullsHeld()).toBe(false);
  document.querySelector<HTMLElement>('#pr-rows button')?.focus();
  expect(made.pullsHeld()).toBe(true);
  document.querySelector<HTMLElement>('#out')?.focus();
  expect(made.pullsHeld()).toBe(false);
});

test('a landed list offers titles, or rebuilds the choices', () => {
  const { made, offered } = holds();
  stop = () => made.pointer.stop();
  made.offer('none');
  made.offer('titles');
  made.offer('all');
  expect(offered).toEqual(['suggest', 'rebuild']);
});

test('the open dialog follows its pull request and learns it is gone', () => {
  const { made, state, followed, gone } = holds();
  stop = () => made.pointer.stop();
  expect(made.followDialog([{ id: 'a' }])).toBeNull();
  state.dialogKey = 'a';
  expect(made.followDialog([{ id: 'a' }])).toBe('a');
  expect(made.followDialog([])).toBe('a');
  expect(gone).toEqual([false, true]);
  expect(followed).toEqual([{ id: 'a' }]);
});

test('a close drawn from the dialog is not followed over', () => {
  const { made, state, followed } = holds();
  stop = () => made.pointer.stop();
  state.dialogKey = 'a';
  state.closedKey = 'a';
  expect(made.followDialog([{ id: 'a' }])).toBe('a');
  expect(followed).toEqual([]);
});

test('a released pointer draws what waits on the list in view', () => {
  const { made, state, settled } = holds();
  stop = () => made.pointer.stop();
  window.dispatchEvent(new Event('blur'));
  state.view = 'issues';
  window.dispatchEvent(new Event('blur'));
  expect(settled).toEqual(['pulls', 'issues']);
});
