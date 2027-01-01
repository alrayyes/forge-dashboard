import { expect, test } from 'vitest';
import type { PullRequestItem } from '#lib/data/wire.js';
import { armedRowChip, mergeWaitChip } from '#lib/wait-chip.js';
import { createRowWaitChips, type RowWaitChipsPage } from './row-wait-chips.js';

const pr = (extra: Partial<PullRequestItem> = {}) =>
  ({ forge: 'f', repo: 'o/n', number: 7, ...extra }) as PullRequestItem;

const armed = (state: string, code = '') =>
  pr({ autoMerge: { state, code, message: '' } } as Partial<PullRequestItem>);

function setUp(over: Partial<RowWaitChipsPage> = {}) {
  return createRowWaitChips({
    autoMergeCiWaitIsStale: () => false,
    isSettled: () => false,
    cancelOpen: () => false,
    tipId: () => 'tip-1',
    rowWaitOf: () => null,
    enableOffered: () => false,
    ago: () => '3 hours ago',
    ...over,
  });
}

test('an unarmed row with nothing to wait on has no chip', () => {
  const chips = setUp();
  expect(chips.unarmedWaitChip(pr())).toBeNull();
  expect(chips.armedChipOf(pr())).toBeNull();
  expect(chips.autoMergeWaitChip(pr())).toBeNull();
});

test('a queued row draws where it stands, over an armed auto-merge', () => {
  const place = { mergeQueuePlace: { state: 'queued', position: 3 } };
  const chips = setUp();
  const row = { ...armed('waiting', 'checks_pending'), ...place };
  expect(chips.autoMergeWaitChip(row as PullRequestItem)).toBeNull();
  const chip = chips.unarmedWaitChip(pr(place as Partial<PullRequestItem>));
  expect(chip?.textContent).toContain('In merge queue');
  expect(chip?.textContent).toContain('Position 3');
  expect(tipOf(chip ?? null)).toContain('when its turn comes');
});

test('a dropped row draws no wait chip', () => {
  const chips = setUp({ rowWaitOf: () => null });
  const row = {
    ...armed('waiting', 'checks_pending'),
    mergeQueuePlace: { state: 'dropped' },
  } as PullRequestItem;
  expect(chips.autoMergeWaitChip(row)).toBeNull();
  expect(chips.unarmedWaitChip(row)).toBeNull();
});

test('a wait on the forge draws a chip named for the row', () => {
  const chip = setUp({ rowWaitOf: () => 'conflict-check' }).unarmedWaitChip(
    pr(),
  );
  expect(chip?.dataset.source).toBe('auto-merge');
  expect(chip?.getAttribute('aria-label')).toContain('o/n#7');
  expect(chip?.getAttribute('aria-describedby')).toBe('tip-1');
});

test('a wait on CI is left to the CI pill', () => {
  expect(setUp({ rowWaitOf: () => 'ci' }).unarmedWaitChip(pr())).toBeNull();
});

test('a plain armed wait with its toggle open draws no chip', () => {
  const chips = setUp({ cancelOpen: () => true });
  expect(
    chips.autoMergeWaitChip(armed('waiting', 'checks_pending')),
  ).toBeNull();
});

test('a plain armed wait on a row with no toggle keeps the chip', () => {
  const chip = setUp().autoMergeWaitChip(armed('waiting', 'checks_pending'));
  expect(chip?.dataset.source).toBe('auto-merge');
});

test('a stopped auto-merge draws no wait chip: it is the merge-state chip', () => {
  const chips = setUp();
  expect(chips.autoMergeWaitChip(armed('stopped', 'checks_failed'))).toBeNull();
  expect(chips.autoMergeWaitChip(armed('stopped', 'refused'))).toBeNull();
});

const tipOf = (chip: HTMLElement | null) =>
  chip?.querySelector('.wait-chip-tip')?.textContent ?? '';

test('an armed wait on CI the pill has finished draws the refresh chip', () => {
  const row = armed('waiting', 'checks_pending');
  const fresh = setUp().autoMergeWaitChip(row);
  const stale = setUp({ autoMergeCiWaitIsStale: () => true }).autoMergeWaitChip(
    row,
  );
  expect(tipOf(stale)).toBe(
    armedRowChip(mergeWaitChip('refresh', true, true)).tooltip,
  );
  expect(tipOf(stale)).not.toBe(tipOf(fresh));
});

test('a settled row keeps its chip though its toggle is open', () => {
  const chips = setUp({ cancelOpen: () => true, isSettled: () => true });
  expect(
    chips.autoMergeWaitChip(armed('waiting', 'checks_pending')),
  ).not.toBeNull();
});

test('the tooltip names the Auto-merge switch only where the row draws it', () => {
  const tip = (enableOffered: boolean) =>
    tipOf(
      setUp({
        rowWaitOf: () => 'conflict-check',
        enableOffered: () => enableOffered,
      }).unarmedWaitChip(pr()),
    );
  expect(tip(true)).toContain('turn on Auto-merge');
  expect(tip(false)).not.toContain('turn on Auto-merge');
});

const asked = { autoRebaseRequestedAt: '2027-01-01T12:00:00Z' };

test('a rebase the dashboard asked for says so, and when (#9370)', () => {
  const chip = setUp().unarmedWaitChip(pr(asked));
  expect(chip?.textContent).toContain('Rebase requested');
  expect(chip?.textContent).toContain('Dependabot');
  expect(chip?.textContent).toContain('3 hours ago');
  expect(chip?.getAttribute('aria-label')).toContain('o/n#7');
  expect(tipOf(chip)).toContain('The dashboard asked Dependabot');
});

test('a request with its own chip, or a settled row, draws no second one', () => {
  const botRequest = { bot: 'dependabot' } as PullRequestItem['botRequest'];
  expect(setUp().unarmedWaitChip(pr({ ...asked, botRequest }))).toBeNull();
  expect(
    setUp({ isSettled: () => true }).unarmedWaitChip(pr(asked)),
  ).toBeNull();
});
