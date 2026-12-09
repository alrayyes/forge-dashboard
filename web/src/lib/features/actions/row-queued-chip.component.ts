import { expect, test, vi } from 'vitest';
import type { PullRequestItem, QueuedActionItem } from '#lib/data/wire.js';
import { queuedCancels } from './queued-cancel.js';
import { createRowQueuedChip } from './row-queued-chip.js';

const queued = (extra: Partial<QueuedActionItem> = {}) =>
  ({
    id: 'q1',
    action: 'update_branch',
    status: 'queued',
    runAt: '2030-01-01T12:00:00Z',
    ...extra,
  }) as QueuedActionItem;

const pr = (extra: Partial<PullRequestItem> = {}) =>
  ({
    forge: 'f',
    repo: 'o/n',
    number: 7,
    queued: queued(),
    ...extra,
  }) as PullRequestItem;

function setUp(request: (id: string) => Promise<void> = async () => {}) {
  const cancels = queuedCancels(() => {}, request);
  const cancel = vi.fn();
  return {
    cancels,
    cancel,
    ...createRowQueuedChip({
      cancels,
      cancel,
      verbs: { update_branch: 'update' } as never,
      resetsIn: () => 'resets in 5m',
    }),
  };
}

const never = () => new Promise<void>(() => {});

test('a row with no queued action has no chip', () => {
  expect(setUp().waitChip(pr({ queued: undefined }))).toBeNull();
});

test('a queued action draws a chip with a named Cancel inside it', () => {
  const chip = setUp().waitChip(pr());
  expect(chip?.dataset.source).toBe('queued');
  const button = chip?.querySelector('button');
  expect(button?.textContent).toBe('Cancel');
  expect(button?.getAttribute('aria-label')).toBe(
    'Cancel queued update for o/n#7',
  );
  expect(button?.classList.contains('wait-chip-action')).toBe(true);
  expect(
    chip?.querySelector('.queued-resets')?.getAttribute('aria-hidden'),
  ).toBe('true');
});

test('an armed row keeps no Cancel in the queued chip', () => {
  const armed = pr({
    allowedActions: [{ action: 'cancel_auto_merge' }],
  } as Partial<PullRequestItem>);
  expect(setUp().waitChip(armed)?.querySelector('button')).toBeNull();
});

test('a cancel in flight reads Cancelling and is pending', () => {
  const s = setUp(never);
  void s.cancels.run('q1');
  const button = s.waitChip(pr())?.querySelector('button');
  expect(button?.textContent).toBe('Cancelling…');
  expect(button?.getAttribute('aria-label')).toBe(
    'Cancelling queued update for o/n#7',
  );
  expect(button?.getAttribute('aria-disabled')).toBe('true');
});

test('a click cancels the queued action', () => {
  const s = setUp();
  s.waitChip(pr())?.querySelector('button')?.click();
  expect(s.cancel).toHaveBeenCalledTimes(1);
  expect(s.cancel.mock.calls[0]?.[0].id).toBe('q1');
});

test('a click on a pending button sends nothing', () => {
  const s = setUp(never);
  void s.cancels.run('q1');
  s.waitChip(pr())?.querySelector('button')?.click();
  expect(s.cancel).not.toHaveBeenCalled();
});

test('a cancelled action draws no chip even while the snapshot lists it', () => {
  const s = setUp();
  s.cancels.begin('q1');
  s.cancels.accepted('q1');
  expect(s.waitChip(pr())).toBeNull();
});

test('the button carries the words it is given', () => {
  const button = setUp().cancelButton(pr(), queued(), 'Cancel queued update');
  expect(button.textContent).toBe('Cancel queued update');
});
