import type { Retyped, Schema } from './data/api.js';
import { hasTimestamp } from './data/first-refresh.js';
import { type ForgeCause, isOutage } from './forge-starting.js';
import { forgeLabelOf } from './forges.js';
import {
  isRateLimited,
  isRunningLow,
  type RateLimitBudget,
} from './rate-limit.js';
import { oldDate } from './time.svelte.js';

// The one live control in a list card header (#3699): status, the time of the
// snapshot on screen, the Live updates switch, and refresh. The time is the
// snapshot's own generatedAt, so a refresh that fails leaves it where it was.

// How long ago a moment was, as "5m ago", or '' when there is no moment to say.
export function agoText(iso: string | null, nowMs: number): string {
  if (!hasTimestamp(iso)) return '';
  const seconds = Math.max(
    0,
    Math.round((nowMs - Date.parse(iso ?? '')) / 1000),
  );
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const date = oldDate(iso ?? '', nowMs);
  if (date) return date;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

// How long ago the snapshot on screen was taken, as "24s ago". The control
// carries no "updated" word: the switch beside it already says what it is.
export function updatedText(iso: string | null, nowMs: number): string {
  return agoText(iso, nowMs);
}

// The forges' health as far as this control reads it.
type CausedForge = Retyped<
  'ForgeHealth',
  {
    cause?: ForgeCause;
    startingReason?: Schema<'ForgeHealth'>['startingReason'];
    forge?: string;
    reachable?: boolean;
    starting?: boolean;
    errorKind?: string;
    // A spent budget makes the forge read-only without making it unreachable.
    rateLimits?: readonly RateLimitBudget[];
    // The last complete read before the outage, when the server says.
    staleSince?: string;
    // What the details of an outage say (#6350), each absent when the server
    // doesn't send it.
    error?: string;
    upstreamStatus?: number;
    failure?: Schema<'ForgeFailure'>;
    providerStatus?: Schema<'ProviderStatus'>;
    repoCount?: number;
    staleRepoCount?: number;
    freshestReadAt?: string;
    // Background refreshes wait until then, to keep a budget for the person.
    // Forge-wide, and possibly already past.
    refreshHeldUntil?: string;
  }
> & {
  // The outage is the first refresh after a restart still running. The page's
  // own, not a field of the contract.
  startupGap?: boolean;
};
export type CausedForges = readonly CausedForge[];

// What a fault says about a forge, worst first (#6350): what stops the person
// acting, then what is degraded. A rate limit is never "unreachable".
const FAULTS: readonly { kind: string; words: string }[] = [
  { kind: 'unauthorized', words: 'token rejected' },
  { kind: 'not_found', words: 'wrong URL' },
  { kind: 'rate_limited', words: 'budget spent' },
  { kind: 'signin_expired', words: 'sign-in expired' },
  { kind: 'upstream_error', words: 'degraded' },
];
const NOT_REACHABLE = 'not reachable';

function rank(kind: string | undefined): number {
  const i = FAULTS.findIndex((f) => f.kind === kind);
  return i < 0 ? FAULTS.length : i;
}

export type Caused = CausedForges[number];

// As the health helpers read a forge: one silent on `reachable` is reachable.
function healthOf(f: Caused) {
  return {
    reachable: f.reachable ?? true,
    starting: f.starting,
    forge: f.forge ?? '',
    errorKind: f.errorKind,
  };
}

// A forge with a spent budget, its reset still ahead, reads as rate limited
// even when the server answers.
function kindOf(f: Caused, now: number): string | undefined {
  const spent = (f.rateLimits ?? []).some((b) => isRateLimited(b, now));
  return spent ? 'rate_limited' : f.errorKind;
}

// What one forge's fault is called, or null when it has none.
export function faultWordsOf(f: Caused, now: number): string | null {
  const kind = kindOf(f, now);
  const found = FAULTS.find((x) => x.kind === kind)?.words;
  if (found) return found;
  return isOutage(healthOf(f)) ? NOT_REACHABLE : null;
}

// The worst fault across the forges, named, with +N for the others.
function faultStatus(down: Caused[], now: number): string | null {
  if (down.length === 0) return null;
  const worst = down.reduce((a, b) =>
    rank(kindOf(b, now)) < rank(kindOf(a, now)) ? b : a,
  );
  const words =
    FAULTS.find((f) => f.kind === kindOf(worst, now))?.words ?? NOT_REACHABLE;
  const more = down.length > 1 ? ` +${down.length - 1}` : '';
  return `${forgeLabelOf(worst.forge ?? '')}: ${words}${more}`;
}

// "Live" is only true while updates arrive and no forge shows rows held from an
// earlier read. Paused comes first: it is what the user asked for. Then a page
// nothing reaches, whose forge health is old too. A start-up outranks a slow
// forge.
export function liveStatus(
  paused: boolean,
  forges: CausedForges = [],
  notUpdating = false,
  now: number = Date.now(),
): string {
  if (paused) return 'Paused';
  if (notUpdating) return 'Not updating';
  // An outage marked as a startup gap is the first refresh still running, so
  // it reads as a start-up, as the banner words it. A rejected token or a
  // wrong URL is never marked.
  const down = forges.filter((f) => isOutage(healthOf(f)));
  const gap = down.filter((f) => f.startupGap);
  const spent = forges.filter(
    (f) => !down.includes(f) && kindOf(f, now) === 'rate_limited',
  );
  const fault = faultStatus(
    [...down.filter((f) => !gap.includes(f)), ...spent],
    now,
  );
  if (fault) return fault;
  if (gap.length > 0) return 'Starting up';
  const starting = forges.filter((f) => f.cause === 'starting');
  if (starting.length > 0)
    return starting.every((f) => f.startingReason === 'reconnect')
      ? 'Reading again'
      : 'Starting up';
  if (forges.some((f) => f.cause === 'slow')) return 'Slow to answer';
  return 'Live';
}

// The amber chip beside the status while a budget runs low (#6350): the first
// forge with one still ahead of its reset. Past the reset, or spent, it says
// nothing, since the status names a spent budget.
// Names only the first forge running low; the chip is a hint, not a list.
export function lowBudgetText(
  forges: CausedForges,
  now: number = Date.now(),
): string | null {
  const low = forges.find((f) =>
    (f.rateLimits ?? []).some((b) => isRunningLow(b, now)),
  );
  return low ? `${forgeLabelOf(low.forge ?? '')}: budget low` : null;
}
