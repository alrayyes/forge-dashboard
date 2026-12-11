// The words of the one banner that says a forge is unreachable (#3719). Each
// fact appears once: which forge, how old the rows on screen are, and that the
// page retries on its own. Forges down together share one sentence.

import type { Schema } from '../../data/api.js';
import {
  isOutage,
  isRefreshOnly,
  isStartupGap,
  type StartingHealth,
} from '../../forge-starting';
import { forgeIds, forgeLabelOf, statusPageUrlOf } from '../../forges';
import { rateLimitSeverity } from '../../rate-limit';

export type DownForge = {
  forge: string;
  label: string;
  // The forge's public status page, empty or absent when it has none.
  statusPageUrl?: string;
  errorKind?: string;
  staleSince?: string;
  // Right after a restart the first refresh is still running (#3554).
  startupGap?: boolean;
  // What the forge answered, for a 5xx that is not an outage (#3527).
  upstreamError?: string;
  // What the forge's own status page reports (#3633), when it has one.
  providerStatus?: ProviderStatus;
  // How the last refresh that asked or missed this forge went wrong, as the
  // server reports it (#4977). Absent from a server that doesn't send it.
  failure?: ForgeFailure;
  // How many repositories still show earlier data, and the newest read of any
  // of them since (#5644). Each is absent when the server doesn't say.
  staleRepoCount?: number;
  freshestReadAt?: string;
  // The freshest read is under a minute older than the snapshot, so the forge
  // is not called unreachable (#6823). Set when the snapshot arrives.
  freshRead?: boolean;
  // When a rate-limited forge's budget comes back, if that is still ahead, or
  // else when it came back. Neither when no budget explains the refusal.
  limitResetsAt?: string;
  limitResetAt?: string;
};

export type SharedFailure = Schema<'SharedFailure'>;

export type ForgeFailure = Schema<'ForgeFailure'>;

// One forge's details, for the person who opens them (#4977): what kind of
// refresh failed and the facts the server recorded. It says what happened, not
// why, since the server doesn't know the cause.
export type FailureDetails = {
  forge: string;
  label: string;
  what: string;
  facts: { term: string; value: string }[];
};

export type ProviderStatus = Schema<'ProviderStatus'>;

export type BannerCopy = {
  headline: string;
  detail: string;
  // The first down forge with a status page to link; a self-hosted forge may
  // have none (#1301).
  statusLink?: { label: string; url: string };
  // Whether a forge's sign-in has to be redone, so the banner offers Sign in
  // (#6954). It is the one fix the reader can make from here.
  signIn: boolean;
  // Whether asking again can help. Not when every forge named needs a sign-in:
  // the same read would fail the same way.
  retry: boolean;
  // A second sentence when a forge itself reports an incident (#3633).
  incident?: string;
  // Per forge that carries a failure; none when no forge does.
  details?: FailureDetails[];
  // Said when the server reports that every forge failing together looks like
  // this side's fault (#5641).
  local?: string;
  // The signals behind it, in plain words, for the details; present with
  // `local`.
  shared?: string[];
  // Per forge, how much data is older and when the freshest read was; absent
  // when the server sent neither fact (#5644).
  older?: string[];
  // The detail cut around the relative age, so the page can tick that part
  // alone (#3745): before + text + after is the detail.
  age?: { since: string; before: string; text: string; after: string };
};

type Format = {
  time: (iso: string) => string;
  ago: (iso: string) => string;
};

// A refused budget is the forge answering, so none of the outage words apply
// to it (#6344).
const isLimited = (f: DownForge) => f.errorKind === 'rate_limited';

// The linked account's token no longer works (#6936). The forge is not down.
const isExpired = (f: DownForge) => f.errorKind === 'signin_expired';

function headlineOf(f: DownForge): string {
  if (isRefreshOnly(f)) return `${f.label}'s last full refresh failed.`;
  // "Is reached" only while a reset is known to be ahead.
  if (isLimited(f))
    return f.limitResetsAt
      ? `${f.label}'s rate limit is reached.`
      : `${f.label}'s rate limit stopped the last read.`;
  if (isExpired(f)) return `${f.label} needs you to sign in again.`;
  if (f.startupGap) return `${f.label} is starting up.`;
  if (f.errorKind === 'upstream_error' && f.upstreamError)
    return `${f.upstreamError}.`;
  return `${f.label} is unreachable.`;
}

// What the page does about it, or what the reader has to fix.
function causeOf(f: DownForge, fmt: Format): string {
  if (f.startupGap) return 'Retrying automatically.';
  // A short wait the forge asked for can end well before the budget's reset, so
  // neither sentence says when the next read is.
  if (isLimited(f)) {
    if (f.limitResetsAt)
      return `${f.label} is not down. Its limit resets at ${fmt.time(f.limitResetsAt)}, and the dashboard retries on its own.`;
    return f.limitResetAt
      ? `${f.label} is not down. Its limit reset at ${fmt.time(f.limitResetAt)}, and the dashboard retries on its own.`
      : 'The dashboard retries on its own.';
  }
  switch (f.errorKind) {
    case 'unauthorized':
      return 'Check the token in Settings.';
    case 'signin_expired':
      return `Your sign-in with ${f.label} has expired or was revoked. Sign in again.`;
    case 'not_found':
      return 'Check the instance URL in Settings.';
    case 'unreachable':
    case 'upstream_error':
      return 'Retrying automatically.';
    default:
      return 'Something went wrong talking to it.';
  }
}

const WHAT: Record<ForgeFailure['path'], string> = {
  error: 'The last refresh failed.',
  deadline: 'The last refresh got no answer in time and was given up.',
  skipped:
    'The last refresh was skipped because the one before it was still running. Nothing was asked.',
};

const ASKED: Record<ForgeFailure['request'], string> = {
  listing: 'Which repositories the forge has',
  querying: 'The repositories themselves',
  refresh: 'The whole refresh',
};

// How a request that got no response came to none, as the server read it from
// the transport. Said as what was seen, not as why the forge is down.
const HOW: Record<NonNullable<ForgeFailure['fault']>, string> = {
  timeout: 'No answer in time',
  dns: 'The name did not resolve',
  refused: 'Nothing was listening',
  reset: 'The connection was dropped',
  tls: 'The secure handshake failed',
  resources: 'This machine ran short of files, memory or ports',
};

const SIGNAL: Record<SharedFailure['signals'][number], string> = {
  deadline: 'A refresh got no answer in time or was not asked',
  timeout: 'No answer in time',
  dns: 'The name did not resolve',
  resources: 'This machine ran short of files, memory or ports',
};

function olderOf(f: DownForge, fmt: Format): string | undefined {
  const parts = [
    f.staleRepoCount
      ? `${f.staleRepoCount} ${f.staleRepoCount === 1 ? 'repository shows' : 'repositories show'} older data.`
      : '',
    // Already beside the full read's time in the sentence above.
    f.freshestReadAt && !isRefreshOnly(f)
      ? `The freshest read was ${fmt.time(f.freshestReadAt)}.`
      : '',
  ].filter(Boolean);
  return parts.length > 0 ? `${f.label}: ${parts.join(' ')}` : undefined;
}

function detailsOf(f: DownForge, fmt: Format): FailureDetails | undefined {
  const x = f.failure;
  if (!x) return undefined;
  return {
    forge: f.forge,
    label: f.label,
    what: WHAT[x.path],
    facts: [
      { term: 'Asked', value: ASKED[x.request] },
      ...(x.fault ? [{ term: 'How it failed', value: HOW[x.fault] }] : []),
      { term: 'Recorded', value: fmt.time(x.at) },
      {
        term: 'In a row',
        value: `${x.consecutive} ${x.consecutive === 1 ? 'refresh' : 'refreshes'}`,
      },
      {
        term: 'Rows last read',
        value: x.lastReadAt ? fmt.time(x.lastReadAt) : 'Never',
      },
    ],
  };
}

// What Copy adds to the banner's sentence (#6912): the same facts the page
// shows as Details and as the lines under the sentence, one per line, each
// under its forge's label. The wording comes from `copy`, so the two can't
// drift. The caller scrubs it (`loadFailureText`).
export function bannerFactLines(copy: BannerCopy, down: DownForge[]): string[] {
  const rank = (f: DownForge) => {
    const i = forgeIds().indexOf(f.forge);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const kinds = [...down]
    .sort((a, b) => rank(a) - rank(b))
    .filter((f) => f.errorKind)
    .map((f) => `${f.label} error kind: ${f.errorKind}`);
  const details = (copy.details ?? []).flatMap((d) => [
    `${d.label}: What: ${d.what}`,
    ...d.facts.map((x) => `${d.label}: ${x.term}: ${x.value}`),
  ]);
  const shared = copy.shared
    ? [
        copy.shared.length > 0
          ? `Shared by every forge: ${copy.shared.join('; ')}`
          : 'Shared by every forge: No single sign was recorded.',
      ]
    : [];
  return [...kinds, ...details, ...(copy.older ?? []), ...shared];
}

function joinLabels(labels: string[]): string {
  return labels.length <= 2
    ? labels.join(' and ')
    : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

// The forge's own report, said when it names something this page uses. A
// restart still waiting for its first answer is not an outage to blame on the
// forge.
function incidentOf(down: DownForge[]): string | undefined {
  const reporter = down.find(
    (f) =>
      !f.startupGap &&
      ((f.providerStatus?.incidents?.length ?? 0) > 0 ||
        (f.providerStatus?.components?.length ?? 0) > 0),
  );
  const incidents = reporter?.providerStatus?.incidents ?? [];
  const components = reporter?.providerStatus?.components ?? [];
  if (incidents.length > 0) {
    const affects =
      components.length > 0 ? ` Affects: ${components.join(', ')}.` : '';
    return `${reporter?.label} reports an incident: ${incidents.join('; ')}.${affects}`;
  }
  if (components.length > 0)
    return `${reporter?.label} reports trouble with: ${components.join(', ')}.`;
  return undefined;
}

function statusLinkOf(down: DownForge[]): BannerCopy['statusLink'] {
  const f = down.find((d) => d.statusPageUrl);
  return f?.statusPageUrl
    ? { label: `${f.label} status`, url: f.statusPageUrl }
    : undefined;
}

function expiredSentence(expired: DownForge[]): string {
  return expired.length === 1
    ? headlineOf(expired[0])
    : `${joinLabels(expired.map((f) => f.label))} need you to sign in again.`;
}

// The forges that did not answer share one sentence, those whose full refresh
// alone failed another, and the rate-limited ones a third.
function headlineFor(down: DownForge[], local: boolean): string {
  const partial = down.filter(isRefreshOnly);
  const limited = down.filter(isLimited);
  const expired = down.filter(isExpired);
  const others = down.filter(
    (f) => !isRefreshOnly(f) && !isLimited(f) && !isExpired(f),
  );
  const sentences: string[] = [];
  if (others.length === 1) sentences.push(headlineOf(others[0]));
  else if (others.length > 1) {
    const names = joinLabels(others.map((f) => f.label));
    const starting = others.every((f) => f.startupGap);
    sentences.push(
      local && !starting
        ? // The fault looks to be on this side, so the headline doesn't say
          // the forges are down (#4977).
          `${names} did not answer this server.`
        : `${names} are ${starting ? 'starting up' : 'unreachable'}.`,
    );
  }
  if (partial.length === 1) sentences.push(headlineOf(partial[0]));
  else if (partial.length > 1)
    sentences.push(
      `The last full refresh of ${joinLabels(partial.map((f) => f.label))} failed.`,
    );
  if (limited.length === 1) sentences.push(headlineOf(limited[0]));
  else if (limited.length > 1) {
    const names = joinLabels(limited.map((f) => f.label));
    sentences.push(
      limited.every((f) => f.limitResetsAt)
        ? `${names} have reached their rate limits.`
        : `Rate limits stopped the last read of ${names}.`,
    );
  }
  if (expired.length > 0) sentences.push(expiredSentence(expired));
  return sentences.join(' ');
}

// The oldest rows on screen are the ones to be careful with.
function oldestOf(down: DownForge[]): string | undefined {
  return down
    .map((f) => f.staleSince)
    .filter((s): s is string => !!s)
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0];
}

// Nothing newer than the last complete read was read.
const sameRead = (f: DownForge) =>
  Date.parse(f.freshestReadAt as string) === Date.parse(f.staleSince as string);

// The sentences that date what is on screen, cut around the one relative age
// the page ticks, and what follows it.
function datesOf(
  down: DownForge[],
  fmt: Format,
): { since?: string; before: string; after: string } {
  const partial = down.filter(isRefreshOnly);
  // A lone failed refresh: the age is of its last complete read.
  if (down.length === 1 && partial.length === 1) {
    const [f] = partial;
    return {
      since: f.staleSince,
      before: `The last complete read was at ${fmt.time(f.staleSince as string)}, `,
      after: sameRead(f)
        ? '.'
        : `. The freshest read was ${fmt.time(f.freshestReadAt as string)}.`,
    };
  }
  const since = oldestOf(down.filter((f) => !isRefreshOnly(f)));
  const named = partial.map((f) =>
    sameRead(f)
      ? `${f.label}'s last complete read was at ${fmt.time(f.staleSince as string)}.`
      : `${f.label}'s last complete read was at ${fmt.time(f.staleSince as string)}, and its freshest read was ${fmt.time(f.freshestReadAt as string)}.`,
  );
  return {
    since,
    before: since ? `Showing data from ${fmt.time(since)}, ` : '',
    after: [since ? '.' : '', ...named.map((n) => ` ${n}`)].join(''),
  };
}

export function bannerCopy(
  down: DownForge[],
  fmt: Format,
  sharedFailure?: SharedFailure,
): BannerCopy {
  // In the order the forge list has them, as the toolbar does. A forge the list
  // lacks goes last; the sort is stable, so those keep the order given.
  const rank = (f: DownForge) => {
    const i = forgeIds().indexOf(f.forge);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const ordered = [...down].sort((a, b) => rank(a) - rank(b));
  const local = sharedFailure?.looksLocal === true;
  const headline = headlineFor(ordered, local);
  const causes = [...new Set(ordered.map((f) => causeOf(f, fmt)))];
  // A status page and an incident report are about outages. A throttle with no
  // budget behind it may be one: a server error that asks for a retry arrives as
  // rate_limited too.
  // A sign-in that expired is no outage of the forge's.
  const outages = ordered.filter(
    (f) =>
      !isExpired(f) && (!isLimited(f) || !(f.limitResetsAt || f.limitResetAt)),
  );
  const dates = datesOf(ordered, fmt);
  const { since, before } = dates;
  const text = since ? fmt.ago(since) : '';
  const after = [dates.after, ...causes.map((c) => ` ${c}`)]
    .join('')
    .replace(/^ /, '');
  const details = ordered
    .map((f) => detailsOf(f, fmt))
    .filter((d): d is FailureDetails => !!d);
  const older = ordered
    .map((f) => olderOf(f, fmt))
    .filter((o): o is string => !!o);
  return {
    headline,
    local: local
      ? // The fact covers every configured forge, and the banner may name
        // fewer (one held by its rate limit has its own banner), so it never
        // names the forges it shows.
        ordered.length === 1
        ? 'This looks like a problem on this side, not at the forges.'
        : 'This looks like a problem on this side, not at the forges. They most likely share one cause.'
      : undefined,
    shared: local ? sharedFailure.signals.map((s) => SIGNAL[s]) : undefined,
    older: older.length > 0 ? older : undefined,
    details: details.length > 0 ? details : undefined,
    detail: before + text + after,
    age: since ? { since, before, text, after } : undefined,
    statusLink: statusLinkOf(outages),
    signIn: ordered.some(isExpired),
    retry: !ordered.every(isExpired),
    incident: incidentOf(outages),
  };
}

type ForgeEntry = StartingHealth &
  Partial<
    Pick<
      Schema<'ForgeHealth'>,
      | 'error'
      | 'upstreamStatus'
      | 'failure'
      | 'staleRepoCount'
      | 'freshestReadAt'
      | 'rateLimits'
    >
  > & {
    providerStatus?: ProviderStatus;
  };

// The forges the banner names: those that were asked and did not answer. One
// held back by its rate limit has that banner instead.
// The resets of the budgets that are low or spent, the ones that can have
// refused the read: the latest still ahead, or else the latest that has passed.
function limitResetsOf(
  f: ForgeEntry,
  now: number,
): Pick<DownForge, 'limitResetsAt' | 'limitResetAt'> {
  const times = (f.rateLimits ?? [])
    .filter((b) => ['low', 'exceeded'].includes(rateLimitSeverity(b, now)))
    .map((b) => b.resetsAt)
    .filter((at) => Number.isFinite(Date.parse(at)))
    .sort((a, b) => Date.parse(b) - Date.parse(a));
  if (times.length === 0) return {};
  return Date.parse(times[0]) > now
    ? { limitResetsAt: times[0] }
    : { limitResetAt: times[0] };
}

export function downForges(
  forges: readonly ForgeEntry[],
  page: {
    // The server restarted a moment ago.
    recentlyStarted?: boolean;
    // The labels of the forges the rate limit banner calls read-only.
    readOnly: ReadonlySet<string>;
    now?: number;
  },
): DownForge[] {
  return forges
    .filter((f) => isOutage(f) && !page.readOnly.has(forgeLabelOf(f.forge)))
    .map((f) => ({
      forge: f.forge,
      label: forgeLabelOf(f.forge),
      statusPageUrl: statusPageUrlOf(f.forge),
      errorKind: f.errorKind,
      staleSince: f.staleSince,
      startupGap: isStartupGap(f, page.recentlyStarted),
      providerStatus: f.providerStatus,
      failure: f.failure,
      staleRepoCount: f.staleRepoCount,
      freshestReadAt: f.freshestReadAt,
      freshRead: f.freshRead,
      ...(f.errorKind === 'rate_limited'
        ? limitResetsOf(f, page.now ?? Date.now())
        : {}),
      // A forge that answered with a 5xx is not unreachable, so it says what it
      // answered (#3527).
      upstreamError:
        f.errorKind === 'upstream_error' && f.upstreamStatus
          ? f.error
          : undefined,
    }));
}
