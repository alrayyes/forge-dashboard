import { beforeEach, expect, test, vi } from 'vitest';
import type { PullRequestItem } from '#lib/data/wire.js';

// What the page wires for what the lists draw for one item: the action cell is
// made first, from the page's own functions read when used, and the parts get
// the cell's four functions and every other input as the page gave it. The two
// factories are replaced by recorders, since what is pinned is the wiring.
// Moved out of Dashboard.svelte's startDashboard (#6994).

const made = vi.hoisted(() => ({
  order: [] as string[],
  cell: null as Record<string, (...a: unknown[]) => unknown> | null,
  parts: null as Record<string, unknown> | null,
}));

vi.mock('./row-action-cell.js', () => ({
  createRowActionCell: (page: Record<string, (...a: unknown[]) => unknown>) => {
    made.order.push('cell');
    made.cell = page;
    return {
      action: () => 'action',
      updateBranch: () => 'updateBranch',
      beside: () => 'beside',
      conflictWarnsAlone: () => 'warnsAlone',
    };
  },
}));
vi.mock('./row-parts.js', () => ({
  createRowParts: (page: Record<string, unknown>) => {
    made.order.push('parts');
    made.parts = page;
    return { pullPart: 1, issuePart: 2, placeAllNotes: 3 };
  },
}));

const { wireRowParts } = await import('./wire-row-parts');

const pr = { forge: 'github', repo: 'a/b', number: 4 } as PullRequestItem;

function setup() {
  const s = {
    view: 'pulls',
    busy: false,
    settled: false,
    fix: 'a' as string | null,
    step: false,
    dependabot: 'd1' as unknown,
    renovate: 'r1' as unknown,
    cancel: 'c1' as unknown,
    close: 'x1' as unknown,
    update: 'u1' as unknown,
    rerun: 'n1' as unknown,
  };
  const page = {
    view: () => s.view,
    pullFields: () => 'pf',
    issueFields: () => 'if',
    oneLine: () => false,
    mergeBusy: () => s.busy,
    isSettled: () => s.settled,
    statusFixName: () => s.fix,
    cancelRenovateRebase: () => s.cancel,
    closeStepShown: () => s.step,
    closeCell: () => s.close,
    rerunCell: () => s.rerun,
    dependabotOffer: () => s.dependabot,
    rowRenovateRebase: () => s.renovate,
    rowUpdateBranchOffer: () => s.update,
    queueOffer: () => null,
    dashboard: { pulls: [] },
  };
  return { s, page: page as unknown as Parameters<typeof wireRowParts>[0] };
}

beforeEach(() => {
  made.order = [];
  made.cell = null;
  made.parts = null;
});

test('makes the action cell first, then the parts, and returns the parts', () => {
  const wired = wireRowParts(setup().page);
  expect(made.order).toEqual(['cell', 'parts']);
  expect(wired).toEqual({ pullPart: 1, issuePart: 2, placeAllNotes: 3 });
});

test("the parts get the cell's four functions", () => {
  wireRowParts(setup().page);
  const parts = made.parts as Record<string, () => string>;
  expect(parts.rowActionCell?.()).toBe('action');
  expect(parts.rowUpdateBranch?.()).toBe('updateBranch');
  expect(parts.rebaseBesideMerge?.()).toBe('beside');
  expect(parts.conflictWarnsAlone?.()).toBe('warnsAlone');
});

test('every other input reaches the parts as the page gave it', () => {
  const { page } = setup();
  wireRowParts(page);
  for (const [name, value] of Object.entries(page)) {
    if (name in made.parts!) expect(made.parts![name]).toBe(value);
  }
  for (const name of ['view', 'pullFields', 'issueFields', 'oneLine'])
    expect(made.parts![name]).toBe((page as Record<string, unknown>)[name]);
});

test('the cell reads each page function when asked, not when made', () => {
  const { s, page } = setup();
  wireRowParts(page);
  const cell = made.cell!;
  const ask = (name: string) => cell[name]?.(pr);
  expect(ask('statusFix')).toBe('a');
  expect(ask('dependabotOffer')).toBe('d1');
  expect(ask('renovateRebase')).toBe('r1');
  expect(ask('cancelRenovateRebase')).toBe('c1');
  expect(ask('closeStepShown')).toBe(false);
  expect(ask('closeCell')).toBe('x1');
  expect(ask('updateBranchOffer')).toBe('u1');
  expect(ask('rerunCell')).toBe('n1');
  expect(ask('isSettled')).toBe(false);
  s.fix = 'b';
  s.dependabot = 'd2';
  s.renovate = 'r2';
  s.cancel = 'c2';
  s.step = true;
  s.close = 'x2';
  s.update = 'u2';
  s.rerun = 'n2';
  s.settled = true;
  expect(ask('statusFix')).toBe('b');
  expect(ask('dependabotOffer')).toBe('d2');
  expect(ask('renovateRebase')).toBe('r2');
  expect(ask('cancelRenovateRebase')).toBe('c2');
  expect(ask('closeStepShown')).toBe(true);
  expect(ask('closeCell')).toBe('x2');
  expect(ask('updateBranchOffer')).toBe('u2');
  expect(ask('rerunCell')).toBe('n2');
  expect(ask('isSettled')).toBe(true);
});

test("mergeBusy is the page's own function, read once", () => {
  const { page } = setup();
  wireRowParts(page);
  expect(made.cell!.mergeBusy).toBe(
    (page as unknown as Record<string, unknown>).mergeBusy,
  );
});
