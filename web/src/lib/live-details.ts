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
  rateLimitWhy,
} from './rate-limit.js';

// What a spent budget leaves working, so the read-only rows aren't taken for
// a broken page (#755).
export const STILL_WORKS = [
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
  stillWorks: string[];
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
  const forge = f.forge ?? '';
  const docsUrl = spent
    ? ((f.rateLimits ?? []).find((b) => b.helpUrl)?.helpUrl ?? '')
    : '';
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
    why: spent ? { text } : null,
    stillWorks: spent ? STILL_WORKS : [],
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
