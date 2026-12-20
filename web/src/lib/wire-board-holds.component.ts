import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PullRequestItem } from '#lib/data/wire.js';
import { MERGE_AVAILABLE } from '#lib/wait-chip.js';
import { type BoardHoldsPage, wireBoardHolds } from './wire-board-holds';

// What the page wires for the list status line, the unlock watch and the board
// holds: that each input the page makes later, or keeps as its own state, is
// read when it is used and not when the wiring is made, that the status line
// goes with the page, and that the holds reach the right row and dialog. Moved
// out of Dashboard.svelte's startDashboard (#6994).

const pr = (number: number) =>
  ({ forge: 'github', repo: 'a/b', number }) as unknown as PullRequestItem;
const KEY = 'github:a/b#1';

function setup() {
  document.body.innerHTML =
    '<p id="list-updates-status"></p>' +
    `<div id="pr-rows"><div class="row" data-pr-key="${KEY}">` +
    '<button id="in-row">Merge</button></div></div>';
  const controller = new AbortController();
  const s = {
    pulls: [pr(1)],
    waits: new Set<number>([1]),
    view: 'pulls',
    states: {} as Record<string, { phase: string }>,
    details: null as { isOpen: () => boolean } | null,
    paused: false,
    title: undefined as string | undefined,
    calls: [] as string[],
    changed: true,
    key: null as string | null,
    closedKey: undefined as string | undefined,
    reconciled: [] as string[],
  };
  const maps = () => ({
    merge: s.states,
    close: {},
    updateBranch: {},
    dependabot: {},
    renovateRebase: {},
    cancelRenovateRebase: {},
    autoMerge: {},
    cancelAutoMerge: {},
  });
  const page = {
    dashboard: {
      get pulls() {
        return s.pulls;
      },
    },
    signal: controller.signal,
    prRows: {
      reconcile: () => {
        s.reconciled.push('pulls');
        return false;
      },
    },
    issueRows: {
      reconcile: () => {
        s.reconciled.push('issues');
        return false;
      },
    },
    boardDialog: {
      key: () => s.key,
      closedKey: () => s.closedKey,
      setGone: (gone: boolean) => s.calls.push(`gone ${gone}`),
    },
    dialogFollow: {
      follow: (item: PullRequestItem) => s.calls.push(`follow ${item.number}`),
    },
    rowWaitOf: (item: PullRequestItem) => s.waits.has(item.number),
    view: () => s.view,
    states: maps,
    details: () => s.details,
    paused: () => s.paused,
    titleFilter: () => s.title,
    suggestTitles: () => s.calls.push('suggest'),
    updateChoices: (typing: boolean) => {
      s.calls.push(`choices ${typing}`);
      return s.changed;
    },
    renderBoth: () => s.calls.push('both'),
  } as unknown as BoardHoldsPage;
  return { s, controller, wired: wireBoardHolds(page) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

test('the status line speaks in its own region and ends with the page', () => {
  const { wired, controller } = setup();
  const region = document.getElementById('list-updates-status');
  wired.announcer.say('List updated: 1 added');
  expect(region?.textContent).toBe('List updated: 1 added');
  controller.abort();
  vi.advanceTimersByTime(20_000);
  // The abort cleared the timer that would have emptied the line.
  expect(region?.textContent).toBe('List updated: 1 added');
});

test('without an abort the line empties by itself', () => {
  const { wired } = setup();
  const region = document.getElementById('list-updates-status');
  wired.announcer.say('x');
  vi.advanceTimersByTime(20_000);
  expect(region?.textContent).toBe('');
});

test('the unlock watch asks the pull requests and the wait read when used', () => {
  const { s, wired } = setup();
  const list = document.getElementById('pr-rows') as HTMLElement;
  const button = document.getElementById('in-row') as HTMLElement;
  wired.unlock.drawn(list);
  button.focus();
  expect(wired.unlock.before(list)).toBe(KEY);
  // The page's list is replaced, and the wait ends: both read again.
  s.pulls = [pr(1), pr(2)];
  s.waits = new Set([2]);
  wired.unlock.drawn(list);
  expect(wired.unlock.before(list)).toBeNull();
  s.waits = new Set([1]);
  wired.unlock.drawn(list);
  expect(wired.unlock.before(list)).toBe(KEY);
  s.pulls = [];
  wired.unlock.drawn(list);
  expect(wired.unlock.before(list)).toBeNull();
});

test('a row that stops waiting under focus is said in the status line', () => {
  const { s, wired } = setup();
  const list = document.getElementById('pr-rows') as HTMLElement;
  const row = list.querySelector('.row') as HTMLElement;
  row.insertAdjacentHTML('afterbegin', '<span class="merge-wait"></span>');
  (document.getElementById('in-row') as HTMLElement).focus();
  const key = wired.unlock.before(list);
  expect(key).toBe(KEY);
  row.querySelector('.merge-wait')?.remove();
  row.insertAdjacentHTML(
    'beforeend',
    '<button id="merge-arm-1">Merge</button>',
  );
  s.waits = new Set();
  wired.unlock.after(list, key);
  expect(document.getElementById('list-updates-status')?.textContent).toBe(
    MERGE_AVAILABLE,
  );
});

test('a row mid-action freezes the board, read from the maps when asked', () => {
  const { s, wired } = setup();
  expect(wired.holds.freezes()).toBe(false);
  s.states = { [KEY]: { phase: 'confirming' } };
  expect(wired.holds.freezes()).toBe(true);
});

test('the details dialog does not freeze, and another modal does', () => {
  const { s, wired } = setup();
  const dialog = document.createElement('dialog');
  dialog.setAttribute('open', '');
  document.body.append(dialog);
  s.details = { isOpen: () => true };
  expect(wired.holds.freezes()).toBe(false);
  s.details = null;
  expect(wired.holds.freezes()).toBe(true);
});

test('pausing holds the issue list, read when asked', () => {
  const { s, wired } = setup();
  expect(wired.holds.issuesHeld()).toBe(false);
  s.paused = true;
  expect(wired.holds.issuesHeld()).toBe(true);
});

test('losing the page settles the list of the view on screen', () => {
  const { s, wired } = setup();
  expect(wired.holds.pointer).toBeDefined();
  window.dispatchEvent(new Event('blur'));
  s.view = 'issues';
  window.dispatchEvent(new Event('blur'));
  s.view = 'pulls';
  window.dispatchEvent(new Event('blur'));
  expect(s.reconciled).toEqual(['pulls', 'issues', 'pulls']);
  wired.holds.pointer.stop();
});

test('offering choices reads the title filter and the choices when asked', () => {
  const { s, wired } = setup();
  wired.holds.offer('titles');
  expect(s.calls).toEqual(['suggest']);
  s.title = 'fix';
  wired.holds.offer('titles');
  expect(s.calls).toEqual(['suggest', 'choices false', 'both']);
  s.changed = false;
  wired.holds.offer('all');
  expect(s.calls).toEqual([
    'suggest',
    'choices false',
    'both',
    'choices false',
  ]);
});

test('the dialog follows its pull request by the key read when asked', () => {
  const { s, wired } = setup();
  expect(wired.holds.followDialog([pr(1)])).toBeNull();
  s.key = KEY;
  expect(wired.holds.followDialog([pr(1)])).toBe(KEY);
  expect(s.calls).toEqual(['gone false', 'follow 1']);
  s.calls = [];
  s.closedKey = KEY;
  wired.holds.followDialog([pr(1)]);
  expect(s.calls).toEqual(['gone false']);
  s.calls = [];
  wired.holds.followDialog([]);
  expect(s.calls).toEqual(['gone true']);
});
