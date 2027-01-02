import type { Schema } from './data/api.js';
import type { LoadFailure } from './data/load-failure-text.js';
import { forgeLabelOf, rateLimitKindOf, statusPageUrlOf } from './forges.js';
import {
  agoText,
  type Caused,
  type CausedForges,
  faultWordsOf,
} from './live-control.js';
import {
  budgetLabel,
  budgetNamed,
  isRateLimited,
  type RateLimitBudget,
  rateLimitWhy,
} from './rate-limit.js';

// What a spent budget leaves working, so the read-only rows aren't taken for
// a broken page (#755).
const STILL_WORKS = [
  'View pipeline: the CI pill on a row opens its checks.',
  'Open a pull request on the forge: the title links straight to it.',
  'Browsing, search and filters, over the last data the dashboard has. The updated time shows how old it is.',
];

const WHAT: Record<Schema<'ForgeFailure'>['path'], string> = {
  error: 'The last refresh failed.',
  deadline: 'The last refresh got no answer in time and was given up.',
  skipped:
    'The last refresh was skipped because the one before it was still running. Nothing was asked.',
};

const ASKED: Record<Schema<'ForgeFailure'>['request'], string> = {
  listing: 'Which repositories the forge has',
  querying: 'The repositories themselves',
  refresh: 'The whole refresh',
};

// How a request that got no response came to none, said as what was seen, not
// as why the forge is down.
const HOW: Record<NonNullable<Schema<'ForgeFailure'>['fault']>, string> = {
  timeout: 'No answer in time',
  dns: 'The name did not resolve',
  refused: 'Nothing was listening',
  reset: 'The connection was dropped',
  tls: 'The secure handshake failed',
  resources: 'This machine ran short of files, memory or ports',
};

const SIGNAL: Record<Schema<'SharedFailure'>['signals'][number], string> = {
  deadline: 'A refresh got no answer in time or was not asked',
  timeout: 'No answer in time',
  dns: 'The name did not resolve',
  resources: 'This machine ran short of files, memory or ports',
};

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
  // One gauge per budget the forge reports, or a single one that says none is
  // reported. None for a forge that is not reachable.
  // limitKind is the forge's own capability, so a gauge with no budget says
  // "No limit." for a forge that has none.
  gauges: {
    kind: string;
    budget: RateLimitBudget | undefined;
    limitKind: string | undefined;
  }[];
  // The state in words and how loudly to say it.
  pill: { label: string; tone: 'ok' | 'warn' | 'bad' };
  // Background refreshes held back to keep a budget for the person, only
  // while the time is still ahead.
  held: string | null;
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
  // What the person can do about it, when the fault says (Settings, or the
  // dashboard retrying on its own).
  next: string | null;
  // The fix the person can make from here: the sign-in has to be redone.
  signIn: boolean;
  // The forge's own report of an incident, for an outage.
  incident: string | null;
  // What the forge answered, for a server error that is not an outage.
  upstream: string | null;
  // How much of the data on screen is older, and the freshest read.
  older: string | null;
  // The facts the server recorded about the last failed refresh.
  failure: { what: string; facts: { term: string; value: string }[] } | null;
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

const CAUSES: Record<string, string> = {
  unauthorized: 'Reconnect the account in Settings.',
  not_found: 'Check the instance URL in Settings.',
  unreachable: 'Retrying automatically.',
  upstream_error: 'Retrying automatically.',
};

const isoTime = (iso: string) => new Date(iso).toLocaleTimeString();

function nextOf(
  f: Caused,
  label: string,
  words: string | null,
  limited: boolean,
) {
  if (words === null) return null;
  // A budget that is spent has its own account above; a refusal with none
  // spent has nothing else to say.
  if (words === 'budget spent')
    return limited ? null : 'The dashboard retries on its own.';
  if (f.errorKind === 'signin_expired')
    return `Your sign-in with ${label} has expired or was revoked. Sign in again.`;
  if (f.startupGap) return 'Retrying automatically.';
  return CAUSES[f.errorKind ?? ''] ?? 'Something went wrong talking to it.';
}

// The forge's own report, said when it names something this page uses. A
// restart still waiting for its first answer is not an outage to blame on the
// forge.
function incidentOf(f: Caused, label: string): string | null {
  const incidents = f.providerStatus?.incidents ?? [];
  const components = f.providerStatus?.components ?? [];
  if (f.startupGap) return null;
  if (incidents.length > 0) {
    const affects =
      components.length > 0 ? ` Affects: ${components.join(', ')}.` : '';
    return `${label} reports an incident: ${incidents.join('; ')}.${affects}`;
  }
  return components.length > 0
    ? `${label} reports trouble with: ${components.join(', ')}.`
    : null;
}

// How many repositories show older data. When every one does, the freshest
// read is no news: none is current, so it names no time (#6350).
function staleCountOf(f: Caused): string {
  const stale = f.staleRepoCount;
  if (!stale) return '';
  if (stale === f.repoCount) {
    return stale === 1
      ? 'The repository shows older data.'
      : `All ${stale} repositories show older data.`;
  }
  return `${stale} ${stale === 1 ? 'repository shows' : 'repositories show'} older data.`;
}

function olderOf(f: Caused, time: (iso: string) => string): string | null {
  const everyOne = !!f.staleRepoCount && f.staleRepoCount === f.repoCount;
  const parts = [
    staleCountOf(f),
    f.freshestReadAt && !everyOne
      ? `The freshest read was ${time(f.freshestReadAt)}.`
      : '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : null;
}

function failureOf(f: Caused, time: (iso: string) => string) {
  const x = f.failure;
  if (!x) return null;
  return {
    what: WHAT[x.path],
    facts: [
      { term: 'Asked', value: ASKED[x.request] },
      ...(x.fault ? [{ term: 'How it failed', value: HOW[x.fault] }] : []),
      { term: 'Recorded', value: time(x.at) },
      {
        term: 'In a row',
        value: `${x.consecutive} ${x.consecutive === 1 ? 'refresh' : 'refreshes'}`,
      },
      {
        term: 'Rows last read',
        value: x.lastReadAt ? time(x.lastReadAt) : 'Never',
      },
    ],
  };
}

// Said once for the whole dialog when the server reports that every forge
// failing together looks like this side's fault.
export function sharedNoteOf(
  shared: Schema<'SharedFailure'> | undefined,
  forges = 2,
): { text: string; signals: string[] } | null {
  if (shared?.looksLocal !== true) return null;
  return {
    text:
      forges === 1
        ? 'This looks like a problem on this side, not at the forges.'
        : 'This looks like a problem on this side, not at the forges. They most likely share one cause.',
    signals: shared.signals.map((s) => SIGNAL[s]),
  };
}

// What an outage adds to the row: what to do, the sign-in, the forge's own
// report and the facts the server recorded.
function outageFacts(
  f: Caused,
  at: {
    label: string;
    words: string | null;
    spent: boolean;
    outage: boolean;
    limited: boolean;
  },
  time: (iso: string) => string,
): Pick<
  ForgeDetails,
  'next' | 'signIn' | 'incident' | 'upstream' | 'older' | 'failure'
> {
  const faulty = at.words !== null;
  return {
    next: nextOf(f, at.label, at.words, at.limited),
    signIn: f.errorKind === 'signin_expired' && faulty && !at.spent,
    incident: at.outage ? incidentOf(f, at.label) : null,
    upstream:
      at.outage &&
      f.errorKind === 'upstream_error' &&
      f.upstreamStatus &&
      f.error
        ? `${f.error}.`
        : null,
    older: faulty ? olderOf(f, time) : null,
    failure: faulty ? failureOf(f, time) : null,
  };
}

const NOT_REACHABLE_WORDS = 'not reachable';
const BUDGETS: RateLimitBudget['name'][] = ['graphql', 'rest'];

function gaugesOf(f: Caused, words: string | null): ForgeDetails['gauges'] {
  const reported = BUDGETS.flatMap((name) => {
    const budget = budgetNamed(f, name);
    return budget
      ? [{ kind: budgetLabel(name), budget, limitKind: undefined }]
      : [];
  });
  if (reported.length > 0) return reported;
  // A forge that can't be reached has no budget to report, so it draws none.
  return words === NOT_REACHABLE_WORDS
    ? []
    : [
        {
          kind: 'API budget',
          budget: undefined,
          limitKind: rateLimitKindOf(f.forge ?? ''),
        },
      ];
}

function pillOf(words: string | null): ForgeDetails['pill'] {
  if (words === null) return { label: 'Answering', tone: 'ok' };
  return {
    label: words.charAt(0).toUpperCase() + words.slice(1),
    tone: words === 'degraded' ? 'warn' : 'bad',
  };
}

// A time already past promises nothing, so it says nothing.
function heldOf(
  until: string | undefined,
  now: number,
  time: (iso: string) => string,
): string | null {
  const at = until ? Date.parse(until) : Number.NaN;
  if (!(at > now)) return null;
  return `Background refreshes are held until ${time(until as string)} to keep some budget for you.`;
}

// Forges with a fault first, each group in the order it came.
export function faultsFirst(rows: readonly ForgeDetails[]): ForgeDetails[] {
  return [
    ...rows.filter((r) => r.words !== null),
    ...rows.filter((r) => r.words === null),
  ];
}

// What Copy error details puts on the clipboard for one forge: its state and
// the same facts the dialog shows. The caller's text goes through the load
// failure scrub, so no address is copied.
export function failureTextOf(
  row: ForgeDetails,
  shared?: Schema<'SharedFailure'>,
): Omit<LoadFailure, 'version'> {
  const note = sharedNoteOf(shared);
  return {
    error: `${forgeLabelOf(row.forge)}: ${row.pill.label}`,
    facts: [
      row.upstream,
      row.incident,
      row.age ? `${row.age}.` : null,
      row.older,
      row.failure?.what,
      ...(row.failure?.facts.map((x) => `${x.term}: ${x.value}`) ?? []),
      note?.text,
      ...(note?.signals ?? []),
    ].filter((x): x is string => Boolean(x)),
  };
}

export function detailsOf(
  f: Caused,
  now: number,
  time: (iso: string) => string = isoTime,
): ForgeDetails {
  const words = faultWordsOf(f, now);
  const gauges = gaugesOf(f, words);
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
    gauges,
    pill: pillOf(words),
    held: heldOf(f.refreshHeldUntil, now, time),
    why: limited ? { text } : null,
    off,
    stillWorks: limited ? STILL_WORKS : [],
    retry: outage,
    ...outageFacts(
      f,
      { label: forgeLabelOf(forge), words, spent, outage, limited },
      time,
    ),
  };
}

// True when some forge has a fault or a budget to show, so the status has
// details to open.
export function hasDetails(forges: CausedForges, now: number): boolean {
  return forges.some((f) => {
    const d = detailsOf(f, now);
    return d.words !== null || (f.rateLimits ?? []).length > 0;
  });
}
