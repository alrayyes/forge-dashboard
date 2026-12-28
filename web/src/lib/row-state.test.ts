import { describe, expect, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { type MergeChip, type RowState, rowState } from './row-state.js';

const pr = (over: Record<string, unknown>) =>
  ({
    forge: 'forgejo',
    repo: 'o/r',
    number: 1,
    ci: 'success',
    mergeStatus: 'mergeable',
    ...over,
  }) as unknown as PullRequestItem;

const stopped = (code?: string) => ({
  state: 'stopped',
  code,
  message: 'x',
});
const waiting = (code?: string) => ({
  state: 'waiting',
  code,
  message: 'x',
});
const blocked = (code: string) => [
  { action: 'merge', blocked: { code, message: 'x' } },
];

const queued = { state: 'queued', position: 2 };
const dropped = { state: 'dropped', reason: 'checks_failed' };

describe('a pull request the merge queue has had', () => {
  test('dropped from it is Stopped, with no auto-merge armed', () => {
    const state = rowState(pr({ mergeQueuePlace: dropped }));
    expect(state.chip).toBe('stopped');
    expect(state.chipLabel).toBe('Stopped');
  });

  test('a conflict outranks the drop', () => {
    const row = pr({ mergeStatus: 'conflicting', mergeQueuePlace: dropped });
    expect(rowState(row).chip).toBe('conflict');
  });

  test('waiting in it has no chip, behind or checking included', () => {
    for (const over of [{ behind: true }, { mergeStatus: 'checking' }])
      expect(rowState(pr({ ...over, mergeQueuePlace: queued })).chip).toBe(
        'none',
      );
  });
});

// Every case names the chip the design's priority picks: Conflict, Stopped,
// Waiting for the forge, Behind. A ready row has no chip.
const chips: [string, Record<string, unknown>, MergeChip][] = [
  ['clean and green', {}, 'none'],
  ['clean with no checks', { ci: 'none' }, 'none'],
  ['conflict', { mergeStatus: 'conflicting' }, 'conflict'],
  [
    'conflict outranks stopped',
    { mergeStatus: 'conflicting', autoMerge: stopped('permission') },
    'conflict',
  ],
  [
    'unconfirmed conflict is still the conflict chip',
    { mergeStatus: 'conflicting', conflictConfirmed: false },
    'conflict',
  ],
  ['refused merge', { autoMerge: stopped('not_mergeable') }, 'stopped'],
  ['missing permission', { autoMerge: stopped('permission') }, 'stopped'],
  [
    'empty pull request',
    { autoMerge: stopped('already_up_to_date') },
    'stopped',
  ],
  [
    'stopped outranks waiting',
    { autoMerge: stopped('permission'), mergeStatus: 'checking' },
    'stopped',
  ],
  [
    'stopped outranks behind',
    { autoMerge: stopped('not_mergeable'), behind: true },
    'stopped',
  ],
  [
    'failing checks are never stopped',
    { ci: 'failure', autoMerge: stopped('checks_failing') },
    'none',
  ],
  [
    'failing checks beside a conflict keep the conflict',
    {
      ci: 'failure',
      mergeStatus: 'conflicting',
      autoMerge: stopped('checks_failing'),
    },
    'conflict',
  ],
  [
    'the forge is checking for conflicts',
    { mergeStatus: 'checking' },
    'waiting',
  ],
  [
    'a status the forge has not reported',
    { allowedActions: blocked('status_unknown') },
    'waiting',
  ],
  [
    'CI still running, merge blocked on it',
    { ci: 'pending', allowedActions: blocked('checks_pending') },
    'waiting',
  ],
  ['armed and waiting', { autoMerge: waiting('checks_pending') }, 'waiting'],
  [
    'behind outranks an armed wait',
    { behind: true, autoMerge: waiting('behind') },
    'behind',
  ],
  [
    'behind outranks CI still running',
    {
      behind: true,
      ci: 'pending',
      allowedActions: blocked('checks_pending'),
    },
    'behind',
  ],
  [
    'the forge not having said outranks behind',
    { behind: true, allowedActions: blocked('status_unknown') },
    'waiting',
  ],
  [
    'an empty pull request has nothing to update',
    { behind: true, empty: true },
    'none',
  ],
  ['behind', { behind: true }, 'behind'],
  ['behind with a failed check', { behind: true, ci: 'failure' }, 'behind'],
  [
    'blocked with CI failing is not ready',
    { mergeStatus: 'blocked', ci: 'failure' },
    'none',
  ],
  ['mergeability not known yet', { mergeStatus: 'unknown' }, 'none'],
  ['CI running and nothing else to say', { ci: 'pending' }, 'none'],
];

describe('the chip text', () => {
  const label = (over: Record<string, unknown>) => rowState(pr(over)).chipLabel;

  test.each<[string, Record<string, unknown>, string | null]>([
    ['nothing to say', {}, null],
    ['conflict', { mergeStatus: 'conflicting' }, 'Conflict'],
    ['stopped', { autoMerge: stopped('permission') }, 'Stopped'],
    [
      'waiting for the forge',
      { allowedActions: blocked('status_unknown') },
      'Waiting for the forge',
    ],
    [
      'behind names the base',
      { behind: true, baseBranch: 'main' },
      'Behind main',
    ],
    [
      'behind with an empty base',
      { behind: true, baseBranch: '' },
      'Behind base',
    ],
    ['behind with no base at all', { behind: true }, 'Behind base'],
    [
      'behind with a blank base',
      { behind: true, baseBranch: '  ' },
      'Behind base',
    ],
  ])('%s', (_name, over, want) => {
    expect(label(over)).toBe(want);
  });
});

describe('rowState', () => {
  test.each(chips)('chip: %s', (_name, over, chip) => {
    expect(rowState(pr(over)).chip).toBe(chip);
  });

  test('checks_failing never turns a row into Stopped', () => {
    for (const mergeStatus of ['mergeable', 'blocked', 'conflicting']) {
      const state = rowState(
        pr({
          ci: 'failure',
          mergeStatus,
          autoMerge: stopped('checks_failing'),
        }),
      );
      expect(state.chip).not.toBe('stopped');
    }
  });

  describe('the conflict', () => {
    const cases: [string, boolean | undefined, RowState['conflict']][] = [
      ['mergeable', undefined, null],
      ['conflicting', undefined, 'confirmed'],
      ['conflicting', true, 'confirmed'],
      ['conflicting', false, 'unconfirmed'],
    ];
    test.each(cases)(
      '%s, confirmed %p is %p',
      (mergeStatus, conflictConfirmed, want) => {
        expect(rowState(pr({ mergeStatus, conflictConfirmed })).conflict).toBe(
          want,
        );
      },
    );
  });

  describe('what the row waits on', () => {
    test('a status the forge has not reported', () => {
      expect(
        rowState(pr({ allowedActions: blocked('status_unknown') })).wait,
      ).toBe('status-unknown');
    });
    test('CI, or the conflict check when the forge is still checking', () => {
      const over = { allowedActions: blocked('checks_pending') };
      expect(rowState(pr(over)).wait).toBe('ci');
      expect(rowState(pr({ ...over, mergeStatus: 'checking' })).wait).toBe(
        'conflict-check',
      );
    });
    test('a wait on CI the pill has moved past is none', () => {
      const over = {
        status: { code: 'checks_pending' },
        allowedActions: blocked('checks_pending'),
      };
      expect(rowState(pr(over), { ciDone: true }).wait).toBeNull();
      expect(rowState(pr(over), { ciDone: false }).wait).toBe('ci');
    });
    test('nothing blocked, nothing waited on', () => {
      expect(rowState(pr({})).wait).toBeNull();
    });
  });
});
