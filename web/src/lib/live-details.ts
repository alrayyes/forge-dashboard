import { forgeLabelOf, statusPageUrlOf } from './forges.js';
import {
  agoText,
  type Caused,
  type CausedForges,
  faultWordsOf,
} from './live-control.js';
import {
  budgetLabel,
  budgetLeftText,
  budgetResetText,
  isRateLimited,
  rateLimitWhy,
} from './rate-limit.js';

// What a spent budget leaves working, so the read-only rows aren't taken for
// a broken page (#755).
const STILL_WORKS = [
  'View pipeline: the CI pill on a row opens its checks.',
  'Open a pull request on the forge: the title links straight to it.',
  'Browsing, search and filters, over the last data the dashboard has. The updated time shows how old it is.',
];

// What the details of the live status say about one forge (#6350).
export type ForgeDetails = {
  forge: string;
  words: string | null;
  // The forge's own status page, or '' when it has none or nothing is wrong.
  statusUrl: string;
  // Where the forge explains its rate limits, for a spent budget.
  docsUrl: string;
  // When the data on screen is from, for an outage that kept saved rows.
  age: string | null;
  budgets: string[];
  // What a spent budget is, so it isn't taken for a fault in the dashboard
  // (#735), and what still works while it is spent (#755).
  why: { text: string } | null;
  // Which actions a spent budget turns off, or null when none is spent.
  off: string | null;
  stillWorks: string[];
  // A Retry is offered only where trying again can help: not for a spent
  // budget, which comes back at its reset, and not for a rejected token or a
  // wrong URL, which only a change in settings fixes.
  retry: boolean;
};

// Which actions need which budget follows proactiveActionLockReason: Merge,
// Update branch, Close and the bot commands are REST calls, auto-merge is
// GraphQL.
function offText(rest: boolean, graphql: boolean): string | null {
  if (rest && graphql) return 'Read-only until the budgets reset.';
  if (rest)
    return 'Merge, Update branch, rebase and Close are unavailable until the REST budget resets. Enable auto-merge still works.';
  if (graphql)
    return 'Enable auto-merge is unavailable until the GraphQL budget resets; everything else works.';
  return null;
}

function offOf(
  spentBudgets: readonly { name: string }[],
  all: readonly { name: string }[],
): string | null {
  // A forge that reports no GraphQL budget (Forgejo) has nothing there to
  // keep working.
  const noGraphql =
    spentBudgets.length > 0 && !all.some((b) => b.name === 'graphql');
  return offText(
    spentBudgets.some((b) => b.name === 'rest'),
    spentBudgets.some((b) => b.name === 'graphql') || noGraphql,
  );
}

const NEEDS_SETTINGS = new Set(['unauthorized', 'not_found', 'signin_expired']);

export function detailsOf(f: Caused, now: number): ForgeDetails {
  const words = faultWordsOf(f, now);
  const budgets = (f.rateLimits ?? []).map(
    (b) =>
      `${budgetLabel(b.name)}: ${budgetLeftText(b)}, ${budgetResetText(b.resetsAt, now)}`,
  );
  const spent = words === 'budget spent';
  const forge = f.forge ?? '';
  // A spent budget is told whatever else is wrong with the forge.
  const spentBudgets = (f.rateLimits ?? []).filter((b) =>
    isRateLimited(b, now),
  );
  const limited = spentBudgets.length > 0;
  const docsUrl = spentBudgets.find((b) => b.helpUrl)?.helpUrl ?? '';
  const off = offOf(spentBudgets, f.rateLimits ?? []);
  const ago = words === null ? '' : agoText(f.staleSince ?? null, now);
  const age = ago ? `Showing data from ${ago}` : null;
  // The status page explains an outage. A spent budget or a setting the
  // person has to change is not one.
  const outage =
    words !== null && !spent && !NEEDS_SETTINGS.has(f.errorKind ?? '');
  const helpUrl = (f.rateLimits ?? []).find((b) => b.helpUrl)?.helpUrl;
  const { text } = rateLimitWhy(forgeLabelOf(forge), helpUrl);
  return {
    forge,
    words,
    statusUrl: outage ? statusPageUrlOf(forge) : '',
    docsUrl,
    age,
    budgets,
    why: limited ? { text } : null,
    off,
    stillWorks: limited ? STILL_WORKS : [],
    retry: outage,
  };
}

// True when some forge has a fault or a budget to show, so the status has
// details to open.
export function hasDetails(forges: CausedForges, now: number): boolean {
  return forges.some((f) => {
    const d = detailsOf(f, now);
    return d.words !== null || d.budgets.length > 0;
  });
}
