// What the rate limits of the forges come to (#361): one alert per forge that
// went read-only (#755), and one per budget that is merely running low. The
// page draws none of it: the live status details do (#6350). The alerts still
// say which forges are read-only and when the first budget comes back.

import { forgeLabelOf } from '../../data/forges';
import {
  budgetLabel,
  budgetNamed,
  isRateLimited,
  isRunningLow,
  type RateLimitBudget,
} from '../../data/rate-limit';
import { remainingBand } from './rate-limit-band';

export type RateLimitAlert =
  | {
      kind: 'readonly';
      forge: string;
      label: string;
      // Which budgets are spent, and when the last one comes back.
      rest: boolean;
      graphql: boolean;
      resetsAt: string;
      // The forge's own page about the budget, when it has one.
      helpUrl?: string;
    }
  | {
      kind: 'low';
      label: string;
      resetsAt: string;
      remaining: number;
      limit: number;
      // The share left in words, steady within a band.
      band: string | null;
    };

// A budget that is spent with its reset still ahead, or null.
function spentOf(
  budget: RateLimitBudget | undefined,
  now: number,
): RateLimitBudget | null {
  return isRateLimited(budget, now) ? budget : null;
}

// GraphQL before REST, as the page has always listed them.
const byLabel = (a: RateLimitBudget, b: RateLimitBudget) =>
  budgetLabel(a.name).localeCompare(budgetLabel(b.name));

type ForgeReading = {
  forge: string;
  reachable?: boolean;
  errorKind?: string;
  rateLimits?: readonly RateLimitBudget[];
};

// The read-only row of a forge with a spent budget, or null.
function readonlyAlert(f: ForgeReading, now: number): RateLimitAlert | null {
  const rest = spentOf(budgetNamed(f, 'rest'), now);
  const graphql = spentOf(budgetNamed(f, 'graphql'), now);
  if (!rest && !graphql) return null;
  const spent = (f.rateLimits ?? []).filter((b) => isRateLimited(b, now));
  const helpUrl = spent.find((b) => b.helpUrl)?.helpUrl;
  const resets = spent
    .map((l) => l.resetsAt)
    .sort((a, b) => Date.parse(b) - Date.parse(a));
  return {
    kind: 'readonly',
    forge: f.forge,
    label: forgeLabelOf(f.forge),
    rest: rest !== null,
    // A forge that reports no GraphQL budget (Forgejo) has nothing there
    // to keep working.
    graphql: graphql !== null || !budgetNamed(f, 'graphql'),
    resetsAt: resets[0],
    ...(helpUrl ? { helpUrl } : {}),
  };
}

// One row per budget of a forge that is merely running low.
function lowAlerts(f: ForgeReading, now: number): RateLimitAlert[] {
  // A read refused for the limit is the status details' to say, once
  // (#6344).
  if (f.reachable === false && f.errorKind === 'rate_limited') return [];
  const name = forgeLabelOf(f.forge);
  // Exceeded is the read-only row; a warning is the gauge's amber stage and
  // nothing here acts on it.
  return [...(f.rateLimits ?? [])]
    .sort(byLabel)
    .filter((rl) => isRunningLow(rl, now))
    .map((rl) => ({
      kind: 'low',
      label: `${name} ${budgetLabel(rl.name)}`,
      resetsAt: rl.resetsAt,
      remaining: rl.remaining,
      limit: rl.limit,
      band: remainingBand(rl),
    }));
}

export function computeRateLimitAlerts(
  forges: readonly ForgeReading[],
  now: number = Date.now(),
): RateLimitAlert[] {
  return forges.flatMap((f) => {
    const readonly = readonlyAlert(f, now);
    return [...(readonly ? [readonly] : []), ...lowAlerts(f, now)];
  });
}
