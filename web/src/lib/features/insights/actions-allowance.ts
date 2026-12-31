// The words and grades of the GitHub Actions allowance card on Insights, from
// GET /api/v1/actions-allowance (#8764). A figure the server didn't send is
// said as missing, never drawn as zero.

import type { Schema } from '#lib/data/api.js';

export type AllowanceAccount = Schema<'ActionsAllowanceAccount'>;

export type AllowanceRead =
  | { kind: 'ready'; accounts: AllowanceAccount[] }
  | { kind: 'signed-out' }
  | { kind: 'failed' };

export async function readActionsAllowance(
  get: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<AllowanceRead> {
  try {
    const res = await get('/api/v1/actions-allowance', {
      headers: { Accept: 'application/json' },
    });
    if (res.status === 401) return { kind: 'signed-out' };
    if (!res.ok) return { kind: 'failed' };
    const { accounts } = (await res.json()) as Schema<'ActionsAllowance'>;
    return Array.isArray(accounts)
      ? { kind: 'ready', accounts }
      : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

export type AllowanceRow = {
  // What is left, or only what was used when the plan is unknown.
  figure: string | null;
  // The share left, in percent. Null draws no bar.
  share: number | null;
  level: 'good' | 'warning' | 'critical' | 'used-up' | null;
  minutes: string | null;
  why: string | null;
  link: { text: string; href: string } | null;
};

const PERMISSIONS = {
  text: 'See permissions',
  href: '/settings.html#connections',
};

const LINK_ACCOUNT = {
  text: 'Link GitHub in Account',
  href: '/account.html#linked-accounts',
};

const usd = (amount: number) =>
  amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

const minutesUsed = (minutes: number) => {
  const whole = Math.round(minutes);
  return `${whole.toLocaleString('en-US')} minute${whole === 1 ? '' : 's'} used this month`;
};

// In cents: 0.6 of 12 is 4.999…% in floating point.
function levelOf(remaining: number, included: number) {
  const left = Math.round(remaining * 100);
  const all = Math.round(included * 100);
  if (left <= 0) return 'used-up';
  if (left * 100 < all * 5) return 'critical';
  return left * 100 < all * 20 ? 'warning' : 'good';
}

const PLAN_UNKNOWN: Record<
  NonNullable<AllowanceAccount['planReason']>,
  Pick<AllowanceRow, 'why' | 'link'>
> = {
  not_allowed: {
    why: "The board can't read this account's plan, so it can't say what is left.",
    link: PERMISSIONS,
  },
  unrecognized: {
    why: "The board doesn't know what this account's plan includes, so it can't say what is left.",
    link: null,
  },
  no_answer: {
    why: "GitHub didn't answer about this account's plan, so the board can't say what is left.",
    link: null,
  },
};

const UNAVAILABLE: Partial<
  Record<AllowanceAccount['status'], Pick<AllowanceRow, 'why' | 'link'>>
> = {
  not_allowed: {
    why: "Unavailable. The GitHub App isn't allowed to read this account's billing.",
    link: PERMISSIONS,
  },
  older_billing: {
    why: "Unavailable. This account is on GitHub's older billing system, which doesn't report this.",
    link: null,
  },
  no_answer: {
    why: "Unavailable. GitHub didn't answer. The board tries again later.",
    link: null,
  },
  personal_account: {
    why: 'Unavailable. GitHub only shows this for a personal account when that account is linked.',
    link: LINK_ACCOUNT,
  },
};

// The App asks for Plan and GitHub still refuses, so the person has a step left.
const APPROVAL_NEEDED = {
  why: "Unavailable. Authorize the GitHub App's new permission: in Account, disconnect GitHub, then link it again.",
  link: LINK_ACCOUNT,
};

const NOTHING = {
  figure: null,
  share: null,
  level: null,
  minutes: null,
} as const;

export function allowanceRow(account: AllowanceAccount): AllowanceRow {
  const { status, includedUsd, remainingUsd, usedUsd, usedMinutes } = account;
  const minutes = usedMinutes === undefined ? null : minutesUsed(usedMinutes);
  if (
    status === 'ok' &&
    includedUsd !== undefined &&
    remainingUsd !== undefined
  ) {
    const level = levelOf(remainingUsd, includedUsd);
    return {
      figure: `${usd(remainingUsd)} of ${usd(includedUsd)} left`,
      share: includedUsd > 0 ? (remainingUsd / includedUsd) * 100 : 0,
      level,
      minutes,
      why:
        level === 'used-up'
          ? "Used up, counting Dependabot's free runs. With nothing left, runs in private repositories stop unless the account pays for more."
          : null,
      link: null,
    };
  }
  if (status === 'plan_unknown' && usedUsd !== undefined) {
    return {
      ...NOTHING,
      figure: `${usd(usedUsd)} used`,
      minutes,
      ...PLAN_UNKNOWN[account.planReason ?? 'unrecognized'],
    };
  }
  if (status === 'not_allowed' && account.approvalNeeded) {
    return { ...NOTHING, ...APPROVAL_NEEDED };
  }
  return {
    ...NOTHING,
    ...(UNAVAILABLE[status] ?? { why: 'Unavailable.', link: null }),
  };
}
