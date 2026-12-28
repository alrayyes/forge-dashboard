import { describe, expect, test } from 'bun:test';
import { branchMarkLabel } from './branch-mark.js';
import type { ForgeNotification } from './forge-notifications.js';
import { noticeMarkLabel } from './row-marks.js';

const notice = (
  kinds: ForgeNotification['kinds'],
  extra: Partial<ForgeNotification> = {},
) =>
  ({
    forge: 'forgejo',
    fullName: 'sandbox/dotfiles',
    number: 61,
    kinds,
    ...extra,
  }) as ForgeNotification;

const row = { forge: 'forgejo', repo: 'sandbox/dotfiles', number: 61 };

describe('the mark on a pull request or issue row', () => {
  test.each([
    [['reviewRequest'], 'Review requested'],
    [['assigned'], 'Assigned to you'],
    [['mention'], 'Mentions you'],
    [['reviewRequest', 'mention'], 'Review requested, mentions you'],
    [
      ['reviewRequest', 'assigned', 'mention'],
      'Review requested, assigned to you, mentions you',
    ],
  ] as const)('%j reads %s', (kinds, label) => {
    expect(noticeMarkLabel([notice([...kinds])], row)).toBe(label);
  });

  test.each([
    ['another forge', { forge: 'github' }],
    ['another repository', { repo: 'sandbox/other' }],
    ['another number', { number: 62 }],
  ])('%s has none', (_, other) => {
    expect(
      noticeMarkLabel([notice(['mention'])], { ...row, ...other }),
    ).toBeNull();
  });

  test('a hidden line leaves no mark', () => {
    expect(
      noticeMarkLabel([notice(['mention'], { hidden: true })], row),
    ).toBeNull();
  });
});

describe('the mark on a branch row', () => {
  const failed = { environment: 'production', state: 'failed' };
  const run = (extra = {}) => ({ workflow: 'nightly', url: '', ...extra });
  const branch = (over: object) =>
    ({ forge: 'forgejo', fullName: 'sandbox/wiki', ...over }) as never;

  test.each([
    ['a failed deployment', { deployments: [failed] }, 'Deployment failed'],
    ['a failed run', { scheduledFailures: [run()] }, 'Scheduled run failed'],
    [
      'two failed runs',
      { scheduledFailures: [run(), run()] },
      '2 scheduled runs failed',
    ],
    [
      'both',
      { deployments: [failed], scheduledFailures: [run()] },
      'Deployment failed, scheduled run failed',
    ],
  ])('%s', (_, over, label) => {
    expect(branchMarkLabel(branch(over))).toBe(label);
  });

  test.each([
    ['nothing failed', {}],
    ['a deployment that passed', { deployments: [{ state: 'success' }] }],
    [
      'only hidden lines',
      {
        deployments: [{ ...failed, hideId: 'a', hidden: true }],
        scheduledFailures: [run({ hideId: 'b', hidden: true })],
      },
    ],
  ])('%s leaves no mark', (_, over) => {
    expect(branchMarkLabel(branch(over))).toBeNull();
  });
});
