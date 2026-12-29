/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { allowanceRow, readActionsAllowance } from './actions-allowance';

const ok = (remainingUsd: number) => ({
  account: 'demo-org',
  status: 'ok' as const,
  includedUsd: 12,
  usedUsd: 12 - remainingUsd,
  remainingUsd,
  usedMinutes: 1240.4,
});

describe('allowanceRow', () => {
  test('says what is left in dollars and the minutes under it', () => {
    expect(allowanceRow(ok(4.56))).toEqual({
      figure: '$4.56 of $12.00 left',
      share: expect.closeTo(38),
      level: 'good',
      minutes: '1,240 minutes used this month',
      why: null,
      link: null,
    });
  });

  test.each([
    [2.4, 'good'],
    [2.39, 'warning'],
    [0.6, 'warning'],
    [0.59, 'critical'],
    [0.01, 'critical'],
    [0, 'used-up'],
  ] as const)('grades %d of $12 left as %s', (left, level) => {
    expect(allowanceRow(ok(left)).level).toBe(level);
  });

  test('one minute is singular', () => {
    expect(allowanceRow({ ...ok(5), usedMinutes: 1 }).minutes).toBe(
      '1 minute used this month',
    );
  });

  test('says why the board reads no further when nothing is left', () => {
    expect(allowanceRow(ok(0)).why).toBe(
      "Used up, counting Dependabot's free runs. With nothing left, runs in private repositories stop unless the account pays for more.",
    );
  });

  test.each([
    [
      'not_allowed',
      "The board can't read this account's plan, so it can't say what is left.",
      { text: 'See permissions', href: '/settings.html#connections' },
    ],
    [
      'unrecognized',
      "The board doesn't know what this account's plan includes, so it can't say what is left.",
      null,
    ],
    [
      'no_answer',
      "GitHub didn't answer about this account's plan, so the board can't say what is left.",
      null,
    ],
  ] as const)(
    'a plan unknown for %s shows what was used and why',
    (planReason, why, link) => {
      expect(
        allowanceRow({
          account: 'demo-user',
          status: 'plan_unknown',
          planReason,
          usedUsd: 7.44,
          usedMinutes: 1240,
        }),
      ).toEqual({
        figure: '$7.44 used',
        share: null,
        level: null,
        minutes: '1,240 minutes used this month',
        why,
        link,
      });
    },
  );

  test.each([
    [
      'not_allowed',
      "Unavailable. The GitHub App isn't allowed to read this account's billing.",
      { text: 'See permissions', href: '/settings.html#connections' },
    ],
    [
      'older_billing',
      "Unavailable. This account is on GitHub's older billing system, which doesn't report this.",
      null,
    ],
    [
      'no_answer',
      "Unavailable. GitHub didn't answer. The board tries again later.",
      null,
    ],
    [
      'personal_account',
      'Unavailable. GitHub only shows this for a personal account when that account is linked.',
      { text: 'Link GitHub in Account', href: '/account.html#linked-accounts' },
    ],
  ] as const)('%s is said in words, never as zero', (status, why, link) => {
    expect(allowanceRow({ account: 'demo', status })).toEqual({
      figure: null,
      share: null,
      level: null,
      minutes: null,
      why,
      link,
    });
  });

  test('a figure that is missing is never drawn as zero', () => {
    const row = allowanceRow({ account: 'demo', status: 'ok' });
    expect(row.figure).toBeNull();
    expect(row.share).toBeNull();
    expect(row.why).toStartWith('Unavailable.');
  });
});

describe('allowanceRow for a linked account GitHub refuses', () => {
  test('says to link the account again to authorize the permission', () => {
    expect(
      allowanceRow({
        account: 'demo-user',
        status: 'not_allowed',
        approvalNeeded: true,
      }),
    ).toEqual({
      figure: null,
      share: null,
      level: null,
      minutes: null,
      why: "Unavailable. Authorize the GitHub App's new permission: in Account, disconnect GitHub, then link it again.",
      link: {
        text: 'Link GitHub in Account',
        href: '/account.html#linked-accounts',
      },
    });
  });
});

describe('readActionsAllowance', () => {
  const answering =
    (body: unknown, status = 200) =>
    () =>
      Promise.resolve(new Response(JSON.stringify(body), { status }));

  test('answers the accounts', async () => {
    const accounts = [{ account: 'demo', status: 'no_answer' as const }];
    expect(
      await readActionsAllowance(answering({ month: '2026-12', accounts })),
    ).toEqual({ kind: 'ready', accounts });
  });

  test('tells a lost session from a failed read', async () => {
    expect(await readActionsAllowance(answering({}, 401))).toEqual({
      kind: 'signed-out',
    });
    expect(await readActionsAllowance(answering({}, 500))).toEqual({
      kind: 'failed',
    });
    expect(await readActionsAllowance(answering({}))).toEqual({
      kind: 'failed',
    });
    expect(
      await readActionsAllowance(() => Promise.reject(new Error('offline'))),
    ).toEqual({ kind: 'failed' });
  });
});
