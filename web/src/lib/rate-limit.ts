// A rate limit is a "wait until" condition, not a transient fault: the
// forge says when the budget comes back, so a blocked action shows that
// time and re-enables itself instead of offering a Retry that can't work
// (#732). Pure helpers, no DOM, so the dashboard page stays the only place
// that touches elements.

import type { Schema } from './data/api.js';
import { formatTime } from './time.svelte';

// The budget as the server reports it: the numbers only. How worried to be
// about them is graded by rateLimitSeverity below (#2929).
export type RateLimit = Pick<
  Schema<'RateLimitBudget'>,
  'limit' | 'remaining' | 'resetsAt'
>;

// One of a forge's named budgets, as the server lists them in `rateLimits`.
export type RateLimitBudget = Schema<'RateLimitBudget'>;

// A forge's budget of that name, if it reported one. The list holds only what
// the forge reported, so a missing one is undefined, never an empty budget.
export function budgetNamed(
  forge: { rateLimits?: readonly RateLimitBudget[] },
  name: RateLimitBudget['name'],
): RateLimitBudget | undefined {
  return forge.rateLimits?.find((b) => b.name === name);
}

const BUDGET_LABELS: Record<RateLimitBudget['name'], string> = {
  graphql: 'GraphQL',
  rest: 'REST',
};

// How the page words a budget's identifier.
export function budgetLabel(name: RateLimitBudget['name']): string {
  return BUDGET_LABELS[name];
}

// What the Insights page says about a budget's last poll, or null. A cost the
// server doesn't know is left out, never worded as zero points.
export function pollCostText(budget: RateLimitBudget): string | null {
  const cost = budget.pollCost;
  if (cost?.state !== 'known' || cost.points === undefined) return null;
  return `Last poll cost ${cost.points.toLocaleString()} point${cost.points === 1 ? '' : 's'}`;
}

// The Insights page's count: what is left of the whole. The GraphQL
// budget is points, which a query can cost several of, not requests. A count
// above its limit means the limit isn't this budget's (see budgetText).
export function budgetLeftText(budget: RateLimitBudget): string {
  const unit = budget.name === 'graphql' ? ' points' : '';
  const left = budget.remaining.toLocaleString('en-US');
  if (budget.remaining > budget.limit) return `${left}${unit} left`;
  return `${left} of ${budget.limit.toLocaleString('en-US')}${unit} left`;
}

// When the budget comes back, under an Insights gauge.
export function budgetResetText(
  resetsAt: string,
  now: number = Date.now(),
): string {
  if (Date.parse(resetsAt) - now < 60_000) return 'resets within a minute';
  return `resets at ${formatTime(resetsAt)}`;
}

export type RateLimitSeverity = 'ok' | 'warning' | 'low' | 'exceeded';

// Under this share of a budget left it is low, under the next it is a warning.
const LOW_FRACTION = 0.05;
const WARNING_FRACTION = 0.2;

// The one grade of a budget, used by the banner, the lock, the footer and the
// Insights gauge. Exceeded is a spent budget whose reset is still ahead (or
// has no usable time): once the reset has passed the forge has refilled it,
// so a stale reading grades low until the next snapshot says otherwise. The
// numbers are the server's; the clock is this tab's.
export function rateLimitSeverity(
  limit: RateLimit,
  now: number = Date.now(),
): RateLimitSeverity {
  if (limit.remaining === 0) {
    const resetsAt = Date.parse(limit.resetsAt);
    if (!Number.isFinite(resetsAt) || resetsAt > now) return 'exceeded';
  }
  if (limit.limit > 0) {
    const fraction = limit.remaining / limit.limit;
    if (fraction < LOW_FRACTION) return 'low';
    if (fraction < WARNING_FRACTION) return 'warning';
  }
  return 'ok';
}

// Whether the overview shows a budget's text: only once it is under 20% left
// or spent. The full budget stays on the Insights page (#3681).
export function showsOnOverview(
  limit: RateLimit,
  now: number = Date.now(),
): boolean {
  return rateLimitSeverity(limit, now) !== 'ok';
}

export const PERMISSION_REASON =
  'Missing permission — reconnect the account or check the App permissions in Settings.';

// True when the banner should say the budget is running low: graded low with
// something still left. A spent budget past its reset grades low too, but it
// is a stale reading the next snapshot replaces, not a budget running low.
export function isRunningLow(
  limit: RateLimit,
  now: number = Date.now(),
): boolean {
  // Past the reset the forge has refilled the budget, so the reading is old and
  // its reset time is no news (#6344).
  if (Date.parse(limit.resetsAt) <= now) return false;
  return limit.remaining > 0 && rateLimitSeverity(limit, now) === 'low';
}

// True while the budget grades exceeded and the reset is still ahead. The
// reset is checked against the clock, not stored, so a stale snapshot can't
// keep an action locked past the reset time (#979).
export function isRateLimited(
  limit: RateLimit | undefined,
  now: number = Date.now(),
): limit is RateLimit {
  if (!limit || rateLimitSeverity(limit, now) !== 'exceeded') return false;
  const resetsAt = Date.parse(limit.resetsAt);
  return Number.isFinite(resetsAt) && resetsAt > now;
}

// "in 12 min", rounded up so it never reads "in 0 min" before the reset.
function minutesUntil(resetsAt: string, now: number = Date.now()): number {
  return Math.max(1, Math.ceil((Date.parse(resetsAt) - now) / 60000));
}

// The sentence shown once per repo group and as each disabled action's
// accessible description. Static between snapshots, so it is never a
// ticking number a screen reader would repeat.
export function rateLimitReasonText(
  forgeLabel: string,
  resetsAt: string | undefined,
  now: number = Date.now(),
): string {
  const head = `${forgeLabel} API rate limit reached.`;
  if (!resetsAt || !Number.isFinite(Date.parse(resetsAt))) {
    return `${head} Actions resume once it resets.`;
  }
  return `${head} Actions resume at ${formatTime(resetsAt)} (in ${minutesUntil(resetsAt, now)} min).`;
}

// What a read that failed on the limit says. Null without a reset time, so the
// caller keeps the server's own reason.
export function rateLimitResetText(
  forgeLabel: string,
  resetsAt: string | undefined,
  now: number = Date.now(),
): string | null {
  if (!resetsAt || !Number.isFinite(Date.parse(resetsAt))) return null;
  return `${forgeLabel} API rate limit reached. It resets at ${formatTime(resetsAt)} (in ${minutesUntil(resetsAt, now)} min).`;
}

// The header's budget text, e.g. "GH REST: 0/5,000 reqs, resets 14:32". The
// label says which budget it is, since GitHub keeps two (#1433). A count
// above its limit means the limit isn't this budget's, so it says what is
// left and doesn't print a ratio that can't be true.
export function budgetText(label: string, limit: RateLimit): string {
  const remaining = limit.remaining.toLocaleString('en-US');
  const resets = `resets ${formatTime(limit.resetsAt)}`;
  if (limit.remaining > limit.limit)
    return `${label}: ${remaining} reqs left, ${resets}`;
  return `${label}: ${remaining}/${limit.limit.toLocaleString('en-US')} reqs, ${resets}`;
}

// Milliseconds until a timer should fire to re-enable actions: just past
// the reset so the clock check above has flipped. Null when there is
// nothing to wait for.
export function msUntilReset(
  resetsAt: string,
  now: number = Date.now(),
): number | null {
  const at = Date.parse(resetsAt);
  if (!Number.isFinite(at) || at <= now) return null;
  return at - now + 250;
}

// What the "Why?" under a read-only banner says (#735). A budget with a help
// link is one the forge counts itself, so the text says so and links to the
// forge's rules; one without comes from a proxy in front of the forge, with
// nothing to link to. Both come from the server's budget, not the forge's name.
export function rateLimitWhy(
  label: string,
  helpUrl: string | undefined,
): { text: string; docsUrl: string | null } {
  if (helpUrl) {
    return {
      text: `${label} gives each token a request budget for every hour, and everything using that token spends it, this dashboard included. When it runs out ${label} refuses requests until the reset time, so this is the forge's limit and not a fault in the dashboard. The dashboard stops asking until then so it doesn't use up what comes back.`,
      docsUrl: helpUrl,
    };
  }
  return {
    text: `${label} itself doesn't count requests; a proxy in front of it does. When the proxy's budget runs out it refuses requests until the reset time, so this is a limit on the way to the forge and not a fault in the dashboard. The dashboard stops asking until then so it doesn't use up what comes back.`,
    docsUrl: null,
  };
}
