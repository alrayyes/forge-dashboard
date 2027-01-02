import { describe, expect, test } from 'bun:test';
import {
  approvalMarkLabel,
  deploymentMarkLabel,
  scheduledMark,
} from '#lib/features/main-branches/index.js';
import type { ForgeNotification } from './data/forge-notifications.js';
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
    expect(approvalMarkLabel({ approval } as never)).toBe(label);
  });

  test('joins the notification words', () => {
    expect(
      noticeMarkLabel([notice(['mention'])], {
        ...row,
        approval: waiting([false]),
      }),
    ).toBe('Mentions you, run awaiting approval');
  });

  test('a waiting deployment marks its branch row, a hidden one aside', () => {
    const approval = waiting([false]);
    const deploymentApprovals = [waiting([true]), waiting([true], true)];

    expect(approvalMarkLabel({ deploymentApprovals } as never)).toBe(
      'Deployment awaiting approval',
    );
    expect(approvalMarkLabel({ approval, deploymentApprovals } as never)).toBe(
      '1 run and 1 deployment awaiting approval',
    );
    expect(
      approvalMarkLabel({
        deploymentApprovals: [waiting([true], true)],
      } as never),
    ).toBeNull();
  });

  test('a hidden approval leaves no mark', () => {
    const approval = waiting([false], true);

    expect(noticeMarkLabel([], { ...row, approval })).toBeNull();
    expect(approvalMarkLabel({ approval } as never)).toBeNull();
  });
});

describe('the marks on a branch row', () => {
  const failed = { environment: 'production', state: 'failed' };
  const run = (extra = {}) => ({ workflow: 'nightly', url: '', ...extra });
  const branch = (over: object) =>
    ({ forge: 'forgejo', fullName: 'sandbox/wiki', ...over }) as never;
  const red = (label: string) => ({ tone: 'red' as const, label });
  const amber = (label: string) => ({ tone: 'amber' as const, label });

  test.each([
    [
      'one failed run',
      { scheduledFailures: [run()] },
      red('Scheduled run failed'),
    ],
    [
      'two failed runs',
      { scheduledFailures: [run(), run()] },
      red('2 scheduled runs failed'),
    ],
    [
      'one missed run',
      { missedSchedules: [run()] },
      amber('Scheduled run missed'),
    ],
    [
      'two missed runs',
      { missedSchedules: [run(), run()] },
      amber('2 scheduled runs missed'),
    ],
    [
      'one turned off',
      { inactiveSchedules: [run()] },
      amber('Scheduled run turned off'),
    ],
    [
      'two turned off',
      { inactiveSchedules: [run(), run()] },
      amber('2 scheduled runs turned off'),
    ],
    [
      'missed and turned off',
      { missedSchedules: [run()], inactiveSchedules: [run()] },
      amber('2 scheduled runs need you'),
    ],
    [
      'failed among others',
      {
        scheduledFailures: [run()],
        missedSchedules: [run()],
        inactiveSchedules: [run()],
      },
      red('3 scheduled runs need you'),
    ],
    [
      'hidden lines beside an open one',
      {
        scheduledFailures: [run({ hidden: true })],
        missedSchedules: [run(), run({ hidden: true })],
        inactiveSchedules: [run({ hidden: true })],
      },
      amber('Scheduled run missed'),
    ],
  ])('%s makes one scheduled mark', (_, over, mark) => {
    expect(scheduledMark(branch(over))).toEqual(mark);
  });

  test('keeps the deployment and the approval marks apart', () => {
    const row = branch({
      deployments: [failed],
      scheduledFailures: [run()],
      approval: waiting([false]),
    });

    expect(deploymentMarkLabel(row)).toBe('Deployment failed');
    expect(scheduledMark(row)).toEqual(red('Scheduled run failed'));
    expect(approvalMarkLabel(row)).toBe('Run awaiting approval');
  });

  test.each([
    ['nothing failed', {}],
    ['a deployment that passed', { deployments: [{ state: 'success' }] }],
    [
      'only hidden lines',
      {
        deployments: [{ ...failed, hideId: 'a', hidden: true }],
        scheduledFailures: [run({ hideId: 'b', hidden: true })],
        missedSchedules: [run({ hidden: true })],
        inactiveSchedules: [run({ hidden: true })],
      },
    ],
  ])('%s leaves no mark', (_, over) => {
    expect(deploymentMarkLabel(branch(over))).toBeNull();
    expect(scheduledMark(branch(over))).toBeNull();
    expect(approvalMarkLabel(branch(over))).toBeNull();
  });
});
