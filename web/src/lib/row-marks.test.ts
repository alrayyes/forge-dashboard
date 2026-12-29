import { describe, expect, test } from 'bun:test';
import { branchMarkLabel, branchMarkTone } from './branch-mark.js';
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

const waiting = (runs: boolean[], hidden = false) => ({
  hideId: 'a',
  hidden,
  runs: runs.map((deployment) => ({ deployment })),
});

describe('the mark for a waiting approval', () => {
  test.each([
    [[false], 'Run awaiting approval'],
    [[false, false], '2 runs awaiting approval'],
    [[true], 'Deployment awaiting approval'],
    [[true, true], '2 deployments awaiting approval'],
    [[false, true], '1 run and 1 deployment awaiting approval'],
    [[false, false, true], '2 runs and 1 deployment awaiting approval'],
  ])('%j reads %s', (runs, label) => {
    const approval = waiting(runs);

    expect(noticeMarkLabel([], { ...row, approval })).toBe(label);
    expect(branchMarkLabel({ approval } as never)).toBe(label);
  });

  test('joins the notification words', () => {
    expect(
      noticeMarkLabel([notice(['mention'])], {
        ...row,
        approval: waiting([false]),
      }),
    ).toBe('Mentions you, run awaiting approval');
  });

  test('is amber on a branch, red once something failed', () => {
    const approval = waiting([true]);

    expect(branchMarkTone({ approval } as never)).toBe('amber');
    expect(
      branchMarkTone({
        approval,
        deployments: [{ state: 'failed' }],
      } as never),
    ).toBe('red');
  });

  test('a waiting deployment marks its branch row, a hidden one aside', () => {
    const approval = waiting([false]);
    const deploymentApprovals = [waiting([true]), waiting([true], true)];

    expect(branchMarkLabel({ deploymentApprovals } as never)).toBe(
      'Deployment awaiting approval',
    );
    expect(branchMarkLabel({ approval, deploymentApprovals } as never)).toBe(
      '1 run and 1 deployment awaiting approval',
    );
    expect(
      branchMarkLabel({
        deploymentApprovals: [waiting([true], true)],
      } as never),
    ).toBeNull();
  });

  test('a hidden approval leaves no mark', () => {
    const approval = waiting([false], true);

    expect(noticeMarkLabel([], { ...row, approval })).toBeNull();
    expect(branchMarkLabel({ approval } as never)).toBeNull();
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

  const missed = (extra = {}) => ({ workflow: 'backups.yml', ...extra });

  test.each([
    [[missed()], 'Scheduled run missed'],
    [[missed(), missed()], '2 scheduled runs missed'],
  ])('a missed run is amber and reads %#', (missedSchedules, label) => {
    const row = branch({ missedSchedules });

    expect(branchMarkLabel(row)).toBe(label);
    expect(branchMarkTone(row)).toBe('amber');
  });

  test('a hidden missed run leaves no mark', () => {
    const missedSchedules = [missed({ hideId: 'm', hidden: true })];

    expect(branchMarkLabel(branch({ missedSchedules }))).toBeNull();
  });

  const inactive = (extra = {}) => ({ workflow: 'links.yml', ...extra });

  test.each([
    [[inactive()], 'Schedule turned off'],
    [[inactive(), inactive()], '2 schedules turned off'],
  ])('a turned-off schedule is amber and reads %#', (list, label) => {
    const row = branch({ inactiveSchedules: list });

    expect(branchMarkLabel(row)).toBe(label);
    expect(branchMarkTone(row)).toBe('amber');
  });

  test('a hidden turned-off schedule leaves no mark', () => {
    const inactiveSchedules = [inactive({ hideId: 'i', hidden: true })];

    expect(branchMarkLabel(branch({ inactiveSchedules }))).toBeNull();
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
