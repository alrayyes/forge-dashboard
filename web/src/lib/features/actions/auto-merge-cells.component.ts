import { expect, test, vi } from 'vitest';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { scheduledOnCopy } from '#lib/forge-copy.js';
import type { LockInfo } from '#lib/lock-info.js';
import {
  type AutoMergeCellsPage,
  createAutoMergeCells,
} from './auto-merge-cells.js';

const pr = (extra: Partial<PullRequestItem> = {}) =>
  ({
    forge: 'f',
    repo: 'o/n',
    number: 7,
    allowedActions: [{ action: 'auto_merge' }, { action: 'cancel_auto_merge' }],
    ...extra,
  }) as unknown as PullRequestItem;

function setUp(over: Partial<AutoMergeCellsPage> = {}) {
  const page: AutoMergeCellsPage = {
    enabling: {},
    cancelling: {},
    proactiveLock: () => null,
    lockedButton: (label, lock) => {
      const span = document.createElement('span');
      span.textContent = `${label}|${typeof lock === 'string' ? lock : lock.reason}`;
      return span;
    },
    cancelOpen: () => true,
    enable: vi.fn(),
    cancel: vi.fn(),
    ...over,
  };
  return { page, cells: createAutoMergeCells(page) };
}

test('a row without the action draws no Enable button', () => {
  const { cells } = setUp();
  expect(cells.enableCell(pr({ allowedActions: [] }))).toBeNull();
});

test('an idle row draws a live Enable button that asks to enable', () => {
  const { cells, page } = setUp();
  const button = cells.enableCell(pr()) as HTMLButtonElement;
  expect(button.textContent).toBe('Enable auto-merge');
  button.click();
  expect(page.enable).toHaveBeenCalledWith(expect.anything(), button);
});

test('an enabling row shows the busy label and ignores a click', () => {
  const item = pr();
  const { cells, page } = setUp({
    enabling: { [prKey(item)]: { phase: 'enabling' } },
  });
  const button = cells.enableCell(item) as HTMLButtonElement;
  expect(button.textContent).toBe('Enabling…');
  button.click();
  expect(page.enable).not.toHaveBeenCalled();
});

test('a locked phase draws the locked button with its own reason', () => {
  const item = pr();
  const { cells } = setUp({
    enabling: { [prKey(item)]: { phase: 'locked', reason: 'Nope' } },
  });
  expect(cells.enableCell(item)?.textContent).toBe('Enable auto-merge|Nope');
});

test('a locked row draws the locked button with the lock reason', () => {
  const { cells } = setUp({
    enabling: {},
    proactiveLock: () => ({ reason: 'Updating' }) as LockInfo,
  });
  expect(cells.enableCell(pr())?.textContent).toBe(
    'Enable auto-merge|Updating',
  );
});

test('a read-only lock draws no Enable button', () => {
  const { cells } = setUp({
    proactiveLock: () => ({ reason: 'x', code: 'rate_limited' }),
  });
  expect(cells.enableCell(pr())).toBeNull();
});

test('Cancel is absent when its action is closed', () => {
  expect(setUp({ cancelOpen: () => false }).cells.cancelCell(pr())).toBeNull();
});

test('Cancel names its focus slot and asks to cancel', () => {
  const { cells, page } = setUp();
  const button = cells.cancelCell(pr()) as HTMLButtonElement;
  expect(button.textContent).toBe('Cancel auto-merge');
  expect(button.dataset.focusSlot).toBe('cancel-auto-merge');
  button.click();
  expect(page.cancel).toHaveBeenCalledTimes(1);
});

test('a cancel in flight shows the busy label and ignores a click', () => {
  const item = pr();
  const { cells, page } = setUp({
    cancelling: { [prKey(item)]: { phase: 'requesting' } },
  });
  const button = cells.cancelCell(item) as HTMLButtonElement;
  expect(button.textContent).toBe('Cancelling…');
  expect(button.getAttribute('aria-label')).toBe('Cancelling auto-merge');
  button.click();
  expect(page.cancel).not.toHaveBeenCalled();
});

test('an idle Cancel is labelled for its action', () => {
  const button = setUp().cells.cancelCell(pr()) as HTMLButtonElement;
  expect(button.getAttribute('aria-label')).toBe('Cancel auto-merge');
  expect(button.title).toBe('');
});

test('a Cancel on a row the forge holds carries the forge title and label', () => {
  const held = pr({
    forge: 'github',
    autoMergeManager: 'dashboard',
    autoMergeHeldBy: 'forge',
  } as Partial<PullRequestItem>);
  const { cells } = setUp();
  const button = cells.cancelCell(held) as HTMLButtonElement;
  const copy = scheduledOnCopy('github');
  expect(button.title).toBe(copy.cancelTitle);
  expect(button.getAttribute('aria-label')).toBe(copy.cancelLabel);
});
