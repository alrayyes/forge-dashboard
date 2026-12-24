import { afterEach, expect, test, vi } from 'vitest';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { setLiveFolds } from '#lib/live-folds.js';
import {
  createRerunCells,
  type RerunCellsPage,
  type RerunStateEntry,
} from './rerun-cells.js';

afterEach(() => {
  vi.useRealTimers();
  setLiveFolds(new Map());
});

const pr = (extra: Partial<PullRequestItem> = {}) =>
  ({
    forge: 'f',
    repo: 'o/n',
    number: 7,
    ci: 'failure',
    updatedAt: 't1',
    allowedActions: [{ action: 'rerun_checks' }],
    ...extra,
  }) as unknown as PullRequestItem;

function setUp(
  over: Partial<RerunCellsPage> = {},
  state: Record<string, RerunStateEntry> = {},
) {
  const page: RerunCellsPage = {
    state,
    holdMs: 1000,
    live: (item) => item,
    proactiveLock: () => null,
    blockedLock: () => null,
    lockedButton: (label, lock) => {
      const span = document.createElement('span');
      span.textContent = `${label}|${typeof lock === 'string' ? lock : lock.reason}`;
      return span;
    },
    send: vi.fn(),
    ...over,
  };
  return { page, cells: createRerunCells(page) };
}

test('a row without the action or a failure draws no button', () => {
  const { cells } = setUp();
  expect(cells.cell(pr({ allowedActions: [] }))).toBeNull();
  expect(cells.cell(pr({ ci: 'success' }))).toBeNull();
});

test('an idle failed row draws a live button that asks to rerun', () => {
  const item = pr();
  const { cells, page } = setUp();
  const button = cells.cell(item) as HTMLButtonElement;
  expect(button.textContent).toBe('Rerun failed checks');
  button.click();
  expect(page.send).toHaveBeenCalledWith(item, true);
});

test('a read-only forge hides the button, a lock shows its reason', () => {
  const readOnly = setUp({
    proactiveLock: () => ({ reason: 'Spent', code: 'rate_limited' }),
  });
  expect(readOnly.cells.cell(pr())).toBeNull();
  const locked = setUp({ proactiveLock: () => ({ reason: 'Wait' }) });
  expect(locked.cells.cell(pr())?.textContent).toBe('Rerun failed checks|Wait');
});

test('a forge with no rerun route shows only the reason', () => {
  const { cells } = setUp({
    blockedLock: () => ({ code: 'rerun_unsupported', reason: 'No route' }),
  });
  expect(cells.cell(pr())?.textContent).toBe('Rerun failed checks|No route');
});

test('a requesting row shows the busy label and ignores a click', () => {
  const item = pr();
  const { cells, page } = setUp({}, { [prKey(item)]: { phase: 'requesting' } });
  const button = cells.cell(item) as HTMLButtonElement;
  expect(button.textContent).toBe('Queuing the rerun…');
  button.click();
  expect(page.send).not.toHaveBeenCalled();
});

test('a queued row shows Rerun queued while the hold lasts', () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const item = pr();
  const { cells } = setUp(
    {},
    { [prKey(item)]: { phase: 'queued', queuedAt: 9_500, updatedAt: 't1' } },
  );
  expect(cells.queued(item)).toBe(true);
  expect(cells.cell(item)?.textContent).toBe('Rerun queued');
});

test('a hold ends when it runs out, CI moves on or the row is gone', () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const item = pr();
  const state = (queuedAt: number): Record<string, RerunStateEntry> => ({
    [prKey(item)]: { phase: 'queued', queuedAt, updatedAt: 't1' },
  });
  expect(setUp({}, state(8_999)).cells.queued(item)).toBe(false);
  expect(setUp({}, state(9_000)).cells.queued(item)).toBe(true);
  expect(
    setUp({ live: () => pr({ ci: 'success' }) }, state(9_500)).cells.queued(
      item,
    ),
  ).toBe(false);
  expect(
    setUp({ live: () => pr({ updatedAt: 't2' }) }, state(9_500)).cells.queued(
      item,
    ),
  ).toBe(false);
  expect(
    setUp({ live: () => undefined }, state(9_500)).cells.queued(item),
  ).toBe(false);
});

test('only a queued phase counts as queued', () => {
  const item = pr();
  const { cells } = setUp({}, { [prKey(item)]: { phase: 'requesting' } });
  expect(cells.queued(item)).toBe(false);
});

test('a failed rerun offers the button again', () => {
  const item = pr();
  const { cells, page } = setUp({}, { [prKey(item)]: { phase: 'failed' } });
  const button = cells.cell(item) as HTMLButtonElement;
  expect(button.textContent).toBe('Rerun failed checks');
  button.click();
  expect(page.send).toHaveBeenCalledWith(item, true);
});

// The page drops a hold that ran out on the next snapshot; until then the
// entry still reads as queued.
test('a hold that ran out still says queued until the page drops it', () => {
  const item = pr();
  const { cells } = setUp(
    {},
    { [prKey(item)]: { phase: 'queued', queuedAt: 0, updatedAt: 't1' } },
  );
  expect(cells.queued(item)).toBe(false);
  expect(cells.cell(item)?.textContent).toBe('Rerun queued');
});

// The button follows the pill, live jobs included (#8114).
const watch = (ci: 'pending' | 'failure') =>
  setLiveFolds(
    new Map([
      [
        prKey(pr()),
        { ci, awaiting: false, counts: {} as never, snapshotCi: 'failure' },
      ],
    ]),
  );

test('a row whose live jobs run again offers no rerun and ends the hold', () => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  const item = pr();
  const { cells } = setUp(
    {},
    { [prKey(item)]: { phase: 'queued', queuedAt: 9_500, updatedAt: 't1' } },
  );
  watch('pending');

  expect(cells.queued(item)).toBe(false);
  expect(cells.cell(item)).toBeNull();
});

test('a row whose live jobs have failed draws the button the server lists', () => {
  const item = pr({ ci: 'pending' });
  const { cells } = setUp();
  watch('failure');

  expect(cells.cell(item)?.textContent).toBe('Rerun failed checks');
});
