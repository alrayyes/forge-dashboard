// What the rate limit banner says (#361): one row per forge that went read-only
// (#755), and one per budget that is merely running low.

import { forgeLabelOf } from '../../forges';
import {
  isRateLimited,
  isRunningLow,
  type RateLimit,
  rateLimitWhy,
} from '../../rate-limit';
import { remainingBand } from '../../rate-limit-band';

export type RateLimitAlert =
  | {
      kind: 'readonly';
      forge: string;
      label: string;
      // Which budgets are spent, and when the last one comes back.
      rest: boolean;
      graphql: boolean;
      resetsAt: string;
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

export function computeRateLimitAlerts(
  forges: readonly {
    forge: string;
    rateLimitREST?: RateLimit;
    rateLimitGraphQL?: RateLimit;
  }[],
  now: number = Date.now(),
): RateLimitAlert[] {
  const out: RateLimitAlert[] = [];
  for (const f of forges) {
    const name = forgeLabelOf(f.forge);
    const rest = isRateLimited(f.rateLimitREST, now) ? f.rateLimitREST : null;
    const graphql = isRateLimited(f.rateLimitGraphQL, now)
      ? f.rateLimitGraphQL
      : null;
    if (rest || graphql) {
      const resets = [rest, graphql]
        .filter((l): l is RateLimit => l !== null)
        .map((l) => l.resetsAt)
        .sort((a, b) => Date.parse(b) - Date.parse(a));
      out.push({
        kind: 'readonly',
        forge: f.forge,
        label: name,
        rest: rest !== null,
        // A forge that reports no GraphQL budget (Forgejo) has nothing there
        // to keep working.
        graphql: graphql !== null || !f.rateLimitGraphQL,
        resetsAt: resets[0],
      });
    }
    for (const [kind, rl] of [
      ['GraphQL', f.rateLimitGraphQL],
      ['REST', f.rateLimitREST],
    ] as const) {
      // Exceeded is the read-only row above; a warning is the gauge's amber
      // stage and nothing here acts on it.
      if (!rl || !isRunningLow(rl, now)) continue;
      out.push({
        kind: 'low',
        label: `${name} ${kind}`,
        resetsAt: rl.resetsAt,
        remaining: rl.remaining,
        limit: rl.limit,
        band: remainingBand(rl),
      });
    }
  }
  return out;
}

// The part of the alerts that is spoken. A low row's count and the countdown
// are left out, so they can move without the banner being drawn anew.
export function rateLimitNews(alerts: readonly RateLimitAlert[]): string {
  return JSON.stringify(
    alerts.map((a) =>
      a.kind === 'readonly'
        ? [a.label, a.kind, a.rest, a.graphql, a.resetsAt]
        : [a.label, a.kind, a.resetsAt, a.band],
    ),
  );
}

export type RateLimitRow = {
  low: boolean;
  label: string;
  timer: string;
  // "Why?" under a read-only row (#735).
  why: {
    summaryLabel: string;
    text: string;
    docs: { url: string; text: string } | null;
  } | null;
};

// Same rounding and format as Insights' own countdown (#361).
function countdown(resetsAt: string, now: number): string {
  const msLeft = new Date(resetsAt).getTime() - now;
  if (msLeft <= 0) return 'resets any moment';
  const totalSeconds = Math.floor(msLeft / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0
    ? `resets in ${minutes}m ${seconds}s`
    : `resets in ${seconds}s`;
}

// Say what is off, not just that something is. Which actions need which budget
// follows proactiveActionLockReason: Merge, Update branch, Close and the bot
// commands are REST calls, auto-merge is GraphQL.
function label(alert: RateLimitAlert, until: string): string {
  if (alert.kind === 'low')
    return `Rate limit running low — ${alert.label}, ${alert.band ? `${alert.band} left, ` : ''}resets at ${until}`;
  if (alert.rest && alert.graphql)
    return `${alert.label} is rate limited. Read-only until ${until}.`;
  if (alert.rest)
    return `${alert.label}'s REST budget is spent. Merge, Update branch, rebase and Close are unavailable until ${until}. Enable auto-merge still works.`;
  return `${alert.label}'s GraphQL budget is spent. Enable auto-merge is unavailable until ${until}; everything else works.`;
}

function why(forge: string, name: string): RateLimitRow['why'] {
  const { text, docsUrl } = rateLimitWhy(forge, name);
  return {
    summaryLabel: `Why? About ${name}'s rate limit`,
    text,
    docs: docsUrl
      ? {
          url: docsUrl,
          text: `${name}'s rate limit rules (opens in a new tab)`,
        }
      : null,
  };
}

export function rateLimitRows(
  alerts: readonly RateLimitAlert[],
  { time, now }: { time: (iso: string) => string; now: number },
): RateLimitRow[] {
  return alerts.map((a) => {
    const left = countdown(a.resetsAt, now);
    return {
      low: a.kind === 'low',
      label: label(a, time(a.resetsAt)),
      timer:
        a.kind === 'low'
          ? `${a.remaining.toLocaleString()} of ${a.limit.toLocaleString()} requests left — ${left}`
          : left,
      why: a.kind === 'readonly' ? why(a.forge, a.label) : null,
    };
  });
}

// A closed disclosure under the banner: the reader sees the read-only state
// first and opens this only if they wonder what is left (#755).
export const STILL_WORKS = [
  'View pipeline: the CI pill on a row opens its checks.',
  'Open a pull request on the forge: the title links straight to it.',
  'Browsing, search and filters, over the last data the dashboard has. The updated time shows how old it is.',
];
