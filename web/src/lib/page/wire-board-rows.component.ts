import { beforeEach, expect, test, vi } from 'vitest';
import type { IssueItem, PullRequestItem } from '#lib/data/wire.js';
import { releasesState } from '../releases-state.svelte';
import { defaultFilters } from '../releases-view';
import { type BoardRowsPage, wireBoardRows } from './wire-board-rows';

// What the page wires for the rows its two lists show and hold back: that each
// input the page makes later, or keeps as its own state, is read when it is
// used and not when the wiring is made, that each list gets its own live-row
// hooks, and that the shown lists are the objects the rows own. Moved out of
// Dashboard.svelte's startDashboard (#6994).

const hooks = vi.hoisted(() => ({
  locks: [] as unknown[][],
  lock: null as unknown,
}));

vi.mock('#lib/data/forge-lock.js', async (original) => ({
  ...(await original<object>()),
  carriedOverLock: (...args: unknown[]) => {
    hooks.locks.push(args);
    return hooks.lock;
  },
}));

const pr = (number: number, title = `t${number}`) =>
  ({
    forge: 'github',
    repo: 'a/b',
    number,
    title,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }) as unknown as PullRequestItem;
const issue = (number: number, title = `t${number}`) =>
  pr(number, title) as unknown as IssueItem;

type Calls = string[];

function setup() {
  const calls: Calls = [];
  const board = (name: string) => ({
    setItems: (items: unknown[], keepPage: boolean) =>
      calls.push(`${name}.setItems ${items.length} ${keepPage}`),
    replaceItems: (items: unknown[]) =>
      calls.push(`${name}.replaceItems ${items.length}`),
  });
  const offers: string[] = [];
  const holds = (name: string) => ({
    offer: (change: string) => offers.push(`${name} ${change}`),
    pullsHeld: () => false,
    issuesHeld: () => false,
    freezes: () => false,
    followDialog: () => null,
  });
  const s = {
    view: 'pulls',
    paused: false,
    sharedState: {
      view: { sort: 'one' },
      shared: { a: 1 },
      pr: { p: 1 },
      issue: { i: 1 },
    } as unknown,
    prBoard: board('pr1'),
    issueBoard: board('issue1'),
    holds: holds('holds1'),
    rowFolds: { draw: () => calls.push('folds1.draw') },
    announcer: {
      listUpdated: (diff: { added: number }) =>
        calls.push(`say1 +${diff.added}`),
    },
    issuePart: (item: IssueItem) => ({ part: item.number, from: 1 }),
    replaced: [] as unknown[][],
    forges: [{ name: 'one' }] as unknown,
    dropped: [] as string[],
    refreshed: 0,
  };
  const page = {
    dashboard: {
      get forges() {
        return s.forges;
      },
    },
    feedback: {
      dropFailedFor: (key: string, except: string) =>
        s.dropped.push(`${key}|${except}`),
    },
    boardDialog: {
      refresh: () => {
        s.refreshed += 1;
      },
    },
    keepFocusAcross: (draw: () => void) => {
      calls.push('keepFocusAcross');
      draw();
    },
    keepPlace: (draw: () => void) => {
      calls.push('keepPlace');
      draw();
    },
    issueList: { replace: (parts: unknown[]) => s.replaced.push(parts) },
    view: () => s.view,
    paused: () => s.paused,
    sharedState: () => s.sharedState,
    prBoard: () => s.prBoard,
    issueBoard: () => s.issueBoard,
    holds: () => s.holds,
    rowFolds: () => s.rowFolds,
    announcer: () => s.announcer,
    issuePart: (item: IssueItem) => s.issuePart(item),
  } as unknown as BoardRowsPage;
  return { s, calls, offers, board, holds, wired: wireBoardRows(page) };
}

beforeEach(() => {
  hooks.locks = [];
  hooks.lock = null;
});

test('the shown lists are the objects the rows own', () => {
  const { wired } = setup();
  expect(wired.prShown).toBe(wired.prRows.shown);
  expect(wired.issueShown).toBe(wired.issueRows.shown);
  wired.prRows.ingest([pr(1)], true, new Set());
  wired.issueRows.ingest([issue(1)], true);
  expect(wired.prShown).toBe(wired.prRows.shown);
  expect(wired.prShown.items).toHaveLength(1);
  expect(wired.issueShown).toBe(wired.issueRows.shown);
  expect(wired.issueShown.items).toHaveLength(1);
});

test('the sort and the filters are read from the shared state when used', () => {
  const { s, wired } = setup();
  s.sharedState = {
    view: { sort: 'repo' },
    shared: { title: 't' },
    pr: {},
    issue: { hideTitleRegex: 't2' },
  };
  wired.prRows.ingest([pr(2), pr(1)], true, new Set());
  expect(wired.prShown.items.map((i) => i.number)).toEqual([1, 2]);
  wired.issueRows.ingest([issue(2), issue(1)], true);
  expect(wired.issueShown.items.map((i) => i.number)).toEqual([1, 2]);
});

test('what is listed follows the filters of the state the page has now, by list', () => {
  const { s, calls, wired } = setup();
  wired.prRows.ingest([pr(1)], true, new Set());
  wired.issueRows.ingest([issue(1)], true);
  calls.length = 0;
  s.sharedState = {
    view: {},
    shared: { title: 'nothing like it' },
    pr: {},
    issue: {},
  };
  // Neither new row is listed, so nothing is announced.
  wired.prRows.ingest([pr(1), pr(2)], false, new Set());
  wired.issueRows.ingest([issue(1), issue(2)], false);
  expect(calls.filter((c) => c.startsWith('say1'))).toEqual(['say1 +0']);
  calls.length = 0;
  s.sharedState = {
    view: {},
    shared: {},
    pr: {},
    issue: { hideTitleRegex: 't3' },
  };
  // A pull request is never hidden by the issue rule, an issue is.
  wired.prRows.ingest([pr(1), pr(2), pr(3)], false, new Set());
  expect(calls.filter((c) => c.startsWith('say1'))).toEqual(['say1 +1']);
  calls.length = 0;
  wired.issueRows.ingest([issue(1), issue(2), issue(3)], false);
  expect(calls.filter((c) => c.startsWith('say1'))).toEqual([]);
});

test('on the Releases page its own filters list a row, and saved Pull requests picks and sort do not', () => {
  const { s, calls, wired } = setup();
  s.view = 'releases';
  s.sharedState = {
    view: { sort: 'repo' },
    shared: { title: 'nothing like it' },
    pr: { ci: 'failing' },
    issue: {},
  };
  wired.prRows.ingest([pr(2), pr(1)], true, new Set());
  expect(wired.prShown.items.map((i) => i.number)).toEqual([2, 1]);
  calls.length = 0;
  wired.prRows.ingest([pr(2), pr(1), pr(3)], false, new Set());
  expect(calls.filter((c) => c.startsWith('say1'))).toEqual(['say1 +1']);
  releasesState.filters = { ...defaultFilters(), search: 'nothing like it' };
  calls.length = 0;
  wired.prRows.ingest([pr(2), pr(1), pr(3), pr(4)], false, new Set());
  expect(calls.filter((c) => c.startsWith('say1'))).toEqual(['say1 +0']);
  releasesState.filters = defaultFilters();
});

test('a pull request draw and its adopt go to the board the page has now', () => {
  const { s, calls, board, wired } = setup();
  s.prBoard = board('pr2');
  wired.prRows.ingest([pr(1)], true, new Set());
  expect(calls).toEqual(['keepFocusAcross', 'pr2.setItems 1 false']);
  calls.length = 0;
  s.prBoard = board('pr3');
  wired.prRows.applyPending();
  expect(calls).toEqual(['pr3.replaceItems 1']);
});

test('an issue draws in its place, the first draw bare, and adopts, on the board the page has now', () => {
  const { s, calls, board, wired } = setup();
  s.issueBoard = board('issue2');
  wired.issueRows.ingest([issue(1)], true);
  expect(calls).toEqual(['keepPlace', 'issue2.setItems 1 true']);
  calls.length = 0;
  s.issueBoard = board('issue3');
  wired.issueRows.applyPending();
  expect(calls).toEqual(['issue3.replaceItems 1']);
});

test('the first issue draw has no place to keep', () => {
  const { s, calls, board, wired } = setup();
  // The draw's own diff is empty, so the unseen path draws once, bare.
  s.issueBoard = board('issue2');
  wired.issueRows.ingest([], false);
  expect(calls).toEqual(['issue2.setItems 0 true']);
});

test('only the pull request page says what changed in its list', () => {
  const { s, calls, wired } = setup();
  wired.prRows.ingest([pr(1)], true, new Set());
  calls.length = 0;
  s.view = 'issues';
  wired.prRows.ingest([pr(1), pr(2)], false, new Set());
  expect(calls.filter((c) => c.startsWith('say1'))).toEqual([]);
  s.view = 'pulls';
  wired.prRows.ingest([pr(1), pr(2), pr(3)], false, new Set());
  expect(calls.filter((c) => c.startsWith('say1'))).toEqual(['say1 +1']);
});

test('an issue update is said through the announcer the page has now', () => {
  const { s, calls, wired } = setup();
  wired.issueRows.ingest([issue(1)], true);
  calls.length = 0;
  const said: string[] = [];
  s.announcer = { listUpdated: (d) => said.push(`say2 +${d.added}`) };
  wired.issueRows.ingest([issue(1), issue(2)], false);
  expect(said).toEqual(['say2 +1']);
  expect(calls.some((c) => c.startsWith('say1'))).toBe(false);
});

test('the holds are read when used, for the offer and for what holds a list', () => {
  const { s, offers, wired } = setup();
  wired.prRows.ingest([pr(1)], true, new Set());
  wired.issueRows.ingest([issue(1)], true);
  offers.length = 0;
  const log: string[] = [];
  s.holds = {
    offer: (c: string) => log.push(`offer ${c}`),
    pullsHeld: () => {
      log.push('pullsHeld');
      return true;
    },
    issuesHeld: () => {
      log.push('issuesHeld');
      return true;
    },
    freezes: () => {
      log.push('freezes');
      return false;
    },
    followDialog: () => {
      log.push('followDialog');
      return null;
    },
  };
  wired.prRows.ingest([pr(1), pr(2)], false, new Set());
  wired.issueRows.ingest([issue(1), issue(2)], false);
  expect(log).toContain('followDialog');
  expect(log).toContain('freezes');
  expect(log).toContain('pullsHeld');
  expect(log).toContain('issuesHeld');
  expect(log.some((l) => l.startsWith('offer'))).toBe(true);
  expect(offers).toEqual([]);
});

test('pausing is read when the list settles, and an idle pass draws the folds the page has now', () => {
  const { s, calls, wired } = setup();
  wired.prRows.ingest([pr(1)], true, new Set());
  calls.length = 0;
  s.paused = true;
  wired.prRows.ingest([pr(1), pr(2)], false, new Set());
  // Held: nothing was drawn or announced, the pass was idle and the dialog
  // chrome refreshed.
  expect(calls).toEqual(['folds1.draw']);
  expect(s.refreshed).toBeGreaterThan(0);
  s.rowFolds = { draw: () => calls.push('folds2.draw') };
  wired.prRows.ingest([pr(1), pr(2), pr(3)], false, new Set());
  expect(calls).toEqual(['folds1.draw', 'folds2.draw']);
  s.paused = false;
  calls.length = 0;
  wired.prRows.reconcile();
  expect(calls).toContain('keepFocusAcross');
  expect(calls).toContain('say1 +2');
});

test('a row the server left out says if its forge answers from the forges the page has now', () => {
  const { s, wired } = setup();
  wired.prRows.ingest([pr(1)], true, new Set());
  s.paused = true;
  const forges = [{ name: 'two' }];
  s.forges = forges;
  hooks.lock = { reason: 'down' };
  wired.prRows.ingest([pr(2)], false, new Set());
  expect(hooks.locks).toEqual([[forges, 'github']]);
});

test('a failure line goes with the row the board drops', () => {
  const { s, wired } = setup();
  wired.prRows.ingest([pr(1), pr(2)], true, new Set());
  wired.prRows.ingest([pr(2)], true, new Set());
  expect(s.dropped).toEqual(['github:a/b#1|']);
});

test('rows replaced in place are drawn by the issue list with the part the page makes now', () => {
  const { s, wired } = setup();
  wired.issueRows.ingest([issue(1)], true);
  s.issuePart = (item) => ({ part: item.number, from: 2 });
  const changed = {
    ...issue(1, 'new title'),
    updatedAt: '2026-01-02T00:00:00Z',
  } as IssueItem;
  wired.issueRows.ingest([changed], false);
  expect(s.replaced).toEqual([[{ part: 1, from: 2 }]]);
});
