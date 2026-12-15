import { hasTimestamp } from './first-refresh.js';
import { type ForgeCause, isOutage } from './forge-starting.js';
import { forgeLabelOf } from './forges.js';

// The one live control in a list card header (#3699): status, the time of the
// snapshot on screen, the Live updates switch, and refresh. The time is the
// snapshot's own generatedAt, so a refresh that fails leaves it where it was.

export function updatedText(iso: string | null, nowMs: number): string {
  if (!hasTimestamp(iso)) return '';
  const seconds = Math.max(
    0,
    Math.round((nowMs - Date.parse(iso ?? '')) / 1000),
  );
  if (seconds < 60) return `updated ${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `updated ${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `updated ${hours}h ago`;
  return `updated ${Math.round(hours / 24)}d ago`;
}

// The forges' health as far as this control reads it.
export type CausedForges = readonly {
  cause?: ForgeCause;
  forge?: string;
  reachable?: boolean;
  starting?: boolean;
  errorKind?: string;
  // The outage is the first refresh after a restart still running.
  startupGap?: boolean;
}[];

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

type Caused = CausedForges[number];

// As the health helpers read a forge: one silent on `reachable` is reachable.
function healthOf(f: Caused) {
  return {
    reachable: f.reachable ?? true,
    starting: f.starting,
    forge: f.forge ?? '',
    errorKind: f.errorKind,
  };
}

// The worst fault across the forges, named, with +N for the others.
function faultStatus(down: Caused[]): string | null {
  if (down.length === 0) return null;
  const worst = down.reduce((a, b) =>
    rank(b.errorKind) < rank(a.errorKind) ? b : a,
  );
  const words =
    FAULTS.find((f) => f.kind === worst.errorKind)?.words ?? NOT_REACHABLE;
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
): string {
  if (paused) return 'Paused';
  if (notUpdating) return 'Not updating';
  // An outage marked as a startup gap is the first refresh still running, so
  // it reads as a start-up, as the banner words it. A rejected token or a
  // wrong URL is never marked.
  const down = forges.filter((f) => isOutage(healthOf(f)));
  const gap = down.filter((f) => f.startupGap);
  const fault = faultStatus(down.filter((f) => !gap.includes(f)));
  if (fault) return fault;
  if (gap.length > 0) return 'Starting up';
  if (forges.some((f) => f.cause === 'starting')) return 'Starting up';
  if (forges.some((f) => f.cause === 'slow')) return 'Slow to answer';
  return 'Live';
}
