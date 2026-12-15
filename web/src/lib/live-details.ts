import { statusPageUrlOf } from './forges.js';
import {
  type Caused,
  type CausedForges,
  faultWordsOf,
  updatedText,
} from './live-control.js';
import { budgetLabel, budgetLeftText, budgetResetText } from './rate-limit.js';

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
  // A Retry is offered only where trying again can help: not for a spent
  // budget, which comes back at its reset, and not for a rejected token or a
  // wrong URL, which only a change in settings fixes.
  retry: boolean;
};

const NEEDS_SETTINGS = new Set(['unauthorized', 'not_found', 'signin_expired']);

export function detailsOf(f: Caused, now: number): ForgeDetails {
  const words = faultWordsOf(f, now);
  const budgets = (f.rateLimits ?? []).map(
    (b) =>
      `${budgetLabel(b.name)}: ${budgetLeftText(b)}, ${budgetResetText(b.resetsAt, now)}`,
  );
  const spent = words === 'budget spent';
  const retry =
    words !== null && !spent && !NEEDS_SETTINGS.has(f.errorKind ?? '');
  const forge = f.forge ?? '';
  const docsUrl = spent
    ? ((f.rateLimits ?? []).find((b) => b.helpUrl)?.helpUrl ?? '')
    : '';
  const age = f.staleSince
    ? `Showing data from ${updatedText(f.staleSince, now).replace(/^updated /, '')}`
    : null;
  return {
    forge,
    words,
    statusUrl: words !== null && !spent ? statusPageUrlOf(forge) : '',
    docsUrl,
    age,
    budgets,
    retry,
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
