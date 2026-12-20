import { expect, test, vi } from 'vitest';
import { createFilterSurfacePage } from './wire-filter-adapters';

// What the page hands wireFilterSurface: what was made before it passes
// straight through, the view is read when a callback runs, and the held picks
// and chips are written and drawn. Moved out of Dashboard.svelte (#6994).

// The fakes are poked at by name, so they are typed loosely.
// biome-ignore lint/suspicious/noExplicitAny: loose fakes
type Loose = Record<string, any>;

const fromWiring = [
  'sharedState',
  'toggles',
  'picks',
  'applyPicks',
  'bar',
  'updateSharedFilterOptions',
] as const;
const fromBoards = ['prBoard', 'issueBoard', 'renderBoth'] as const;
const fromNow = [
  'reads',
  'dashboard',
  'prRows',
  'issueRows',
  'boardState',
] as const;

function build() {
  const named = (names: readonly string[]) =>
    Object.fromEntries(names.map((name) => [name, { name }]));
  const wiring: Loose = {
    ...named(fromWiring),
    sharedControls: { syncPills: { name: 'syncPills' } },
    boards: named(fromBoards),
  };
  const log: string[] = [];
  const now: Loose = {
    ...named(fromNow),
    leaving: { signal: { name: 'signal' } },
    empty: { draw: vi.fn() },
    drawNow: vi.fn(() => log.push('draw')),
  };
  let late = { view: 'pulls', pullsView: true };
  const write = {
    held: vi.fn(() => log.push('held')),
    chips: vi.fn(() => log.push('chips')),
  };
  const page = createFilterSurfacePage(
    wiring as never,
    now as never,
    () => late as never,
    write,
  ) as unknown as Loose;
  return {
    page,
    wiring,
    now,
    write,
    log,
    swapLate: (next: typeof late) => (late = next),
  };
}

test.each(fromWiring)('%s reaches the page unchanged', (name) => {
  const t = build();
  expect(t.page[name]).toBe(t.wiring[name]);
});

test.each(fromBoards)('%s reaches the page from the boards', (name) => {
  const t = build();
  expect(t.page[name]).toBe(t.wiring.boards[name]);
});

test.each(fromNow)('%s reaches the page unchanged', (name) => {
  const t = build();
  expect(t.page[name]).toBe(t.now[name]);
});

test('the pill sync and the leaving signal are taken from their objects', () => {
  const t = build();
  expect(t.page.syncPills).toBe(t.wiring.sharedControls.syncPills);
  expect(t.page.signal).toBe(t.now.leaving.signal);
});

test('the page has exactly the fields the filter surface reads', () => {
  const t = build();
  expect(Object.keys(t.page).sort((a, b) => a.localeCompare(b))).toEqual(
    [
      ...fromWiring,
      ...fromBoards,
      ...fromNow,
      'syncPills',
      'signal',
      'view',
      'pullsView',
      'drawEmpty',
      'setHeld',
      'setChips',
    ].sort((a, b) => a.localeCompare(b)),
  );
});

test('the view is read when each callback runs', () => {
  const t = build();
  expect(t.page.view()).toBe('pulls');
  expect(t.page.pullsView()).toBe(true);
  t.swapLate({ view: 'issues', pullsView: false });
  expect(t.page.view()).toBe('issues');
  expect(t.page.pullsView()).toBe(false);
});

test('the empty message is drawn with the chips, the filters and the store', () => {
  const t = build();
  const chips = [{ key: 'a' }];
  t.page.drawEmpty(chips);
  expect(t.now.empty.draw).toHaveBeenCalledWith(
    chips,
    t.wiring.sharedState,
    t.now.dashboard,
  );
});

test.each([
  ['setHeld', 'held'],
  ['setChips', 'chips'],
] as const)('%s writes the page state, then draws', (callback, key) => {
  const t = build();
  const value = [{ key }];
  t.page[callback](value);
  expect(t.write[key]).toHaveBeenCalledWith(value);
  expect(t.log).toEqual([key, 'draw']);
});
