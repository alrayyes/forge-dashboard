import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { datedBy } from '#lib/data/activity.js';
import { prKey } from '#lib/data/pull-key.js';
import * as rows from '#lib/features/rows/index.js';
import { wireRowCells } from './wire-row-cells';

// What the page wires for drawing rows: the merge state made by the locks and
// read by both readers, the cells given the same title hover, the sort read at
// each draw, and the two lists only where their containers are. Moved out of
// Dashboard.svelte's startDashboard (#6994).

vi.mock('#lib/features/rows/index.js', { spy: true });

const pr = { forge: 'f', repo: 'r/x', number: 3 };
let sort: 'updated' | 'created' = 'updated';

function setup(containers: string[]) {
  document.body.innerHTML = containers
    .map((id) => `<div id="${id}"></div>`)
    .join('');
  const made: Record<string, unknown>[] = [];
  const locks = {
    lockableMap() {
      const map: Record<string, { phase?: string }> = {};
      made.push(map);
      return map;
    },
  };
  const wired = wireRowCells({
    locks: locks as never,
    sort: () => sort as never,
  });
  return { wired, made };
}

beforeEach(() => {
  sort = 'updated';
  vi.mocked(rows.createRowCells).mockClear();
});
afterEach(() => {
  document.body.innerHTML = '';
});

test("the merge state is the locks' own map, made once, and both readers look it up when asked", () => {
  const { wired, made } = setup([]);
  expect(made).toHaveLength(1);
  expect(wired.mergeState).toBe(made[0]);
  expect(wired.mergeBusy(pr as never)).toBe(false);
  expect(wired.isSettled(pr as never)).toBe(false);
  wired.mergeState[prKey(pr)] = { phase: 'merging' };
  expect(wired.mergeBusy(pr as never)).toBe(true);
  expect(wired.isSettled(pr as never)).toBe(false);
  wired.mergeState[prKey(pr)] = { phase: 'merged' };
  expect(wired.mergeBusy(pr as never)).toBe(false);
  expect(wired.isSettled(pr as never)).toBe(true);
  wired.titleHover.destroy();
  wired.rowCells.destroy();
  wired.footerButtons.destroy();
});

test('the cells are made once, with the title hover this returns and the clock', () => {
  const { wired } = setup([]);
  expect(rows.createRowCells).toHaveBeenCalledTimes(1);
  const arg = vi.mocked(rows.createRowCells).mock.calls[0][0];
  expect(arg.titleHover).toBe(wired.titleHover);
  expect(arg.ago).toBe(rows.relativeTime);
  wired.titleHover.destroy();
  wired.rowCells.destroy();
  wired.footerButtons.destroy();
});

test('the date a row shows follows the sort at each draw, not the one at construction', () => {
  const { wired } = setup([]);
  const dated = vi.mocked(rows.createRowCells).mock.calls[0][0].dated;
  expect(dated?.()).toEqual(datedBy('updated' as never));
  sort = 'created';
  expect(dated?.()).toEqual(datedBy('created' as never));
  expect(datedBy('created' as never)).not.toEqual(datedBy('updated' as never));
  wired.titleHover.destroy();
  wired.rowCells.destroy();
  wired.footerButtons.destroy();
});

test('a list is made only where its container is, each in its own', () => {
  const none = setup([]);
  expect(none.wired.pullList).toBeUndefined();
  expect(none.wired.issueList).toBeUndefined();
  none.wired.rowCells.destroy();
  none.wired.titleHover.destroy();
  none.wired.footerButtons.destroy();

  const pulls = setup(['pr-rows']);
  expect(pulls.wired.pullList).toBeDefined();
  expect(pulls.wired.issueList).toBeUndefined();
  pulls.wired.rowCells.destroy();
  pulls.wired.titleHover.destroy();
  pulls.wired.footerButtons.destroy();

  const issues = setup(['issue-rows']);
  expect(issues.wired.pullList).toBeUndefined();
  expect(issues.wired.issueList).toBeDefined();
  issues.wired.rowCells.destroy();
  issues.wired.titleHover.destroy();
  issues.wired.footerButtons.destroy();
});
