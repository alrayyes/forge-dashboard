import type { Retyped, Schema } from './data/api.js';
import { forgeLabelOf } from './forges';

// A restart or a reconnect shows saved rows before the forge has been asked.
// Those forges are "starting", which is not an outage: this module keeps the
// wording for each state in one place so the page never reads the gap as
// "unreachable".

// Why the server holds a forge's rows from an earlier read, absent when it
// doesn't.
export type ForgeCause = NonNullable<Schema<'ForgeHealth'>['cause']>;

// The part of a forge's health the wording reads, from api/openapi.yaml, which
// describes each field. `forge` and `errorKind` stay any string: the page
// words a name or a kind it doesn't know neutrally.
export type StartingHealth = Pick<Schema<'ForgeHealth'>, 'reachable'> &
  Partial<
    Pick<
      Schema<'ForgeHealth'>,
      | 'starting'
      | 'startingReason'
      | 'cause'
      | 'staleSince'
      | 'rowsReadAt'
      | 'freshestReadAt'
    >
  > &
  Retyped<'ForgeHealth', { forge: string; errorKind?: string }> & {
    // The freshest read is under a minute older than the snapshot (#6823).
    freshRead?: boolean;
  };

// A forge that says it can't be reached. One that is silent on it is not
// treated as down: a missing `reachable` counts as reachable, where the old
// `!reachable` test read it as down. The server always sends the field, so
// only a hand-built entry is affected. Every lock, banner and chip follows this one rule.
export function isUnreachable(h: { reachable?: boolean }): boolean {
  return h.reachable === false;
}

// A starting forge that the running server is reading again, after it was
// connected or its settings changed. Anything else starting is a server start,
// an older server's silence on the reason included.
export function isReconnecting(h: {
  starting?: boolean;
  startingReason?: string;
}): boolean {
  return !!h.starting && h.startingReason === 'reconnect';
}

// The banner over rows that still show a saved status, for the forges that
// are starting.
export function startingRowsBanner(
  shown: readonly { forge: string }[],
  forges: readonly StartingHealth[],
): string {
  const rows =
    shown.length === 1
      ? '1 repository shows'
      : `${shown.length} repositories show`;
  // Only the forges whose rows are shown: a quiet one is not named.
  const starting = forges.filter(
    (f) => f.starting && shown.some((r) => r.forge === f.forge),
  );
  if (!starting.every(isReconnecting))
    return `The app is starting up, so ${rows} the status saved by the last run until the first refresh answers. Those rows are marked stale.`;
  const kinds = [...new Set(starting.map((f) => f.forge))];
  const names = kinds.map(forgeLabelOf).join(' and ');
  return `Forge Board is reading ${names} again, so ${rows} the saved status until ${names} ${kinds.length === 1 ? 'answers' : 'answer'}. Those rows are marked stale.`;
}

// True only for a forge that was asked and did not answer.
export function isOutage(h: StartingHealth): boolean {
  return isUnreachable(h) && !h.starting;
}

// An outage the server says is probably the first refresh still running: it
// restarted in the last few minutes (`recentlyStarted`) and the forge has not
// answered yet. A wrong token or instance URL is never that, so it keeps the
// outage wording.
export function isStartupGap(
  h: StartingHealth,
  recentlyStarted: boolean | undefined,
): boolean {
  if (!recentlyStarted || !isOutage(h)) return false;
  return (
    h.errorKind === undefined ||
    h.errorKind === 'unreachable' ||
    h.errorKind === 'upstream_error'
  );
}

// Saved rows younger than this are not worth a warning after a restart
// (#5995): there is nothing to wait for or act on. At or past it the page says
// "starting up" as before, since the rows may really be old.
export const QUIET_RESTART_MS = 5 * 60_000;

// A forge still starting up whose saved rows are younger than the threshold.
// The server clears `starting` once the forge has missed its passes, so a forge
// that has been asked and failed never counts.
export function isQuietRestart(h: StartingHealth, now: number): boolean {
  if (!h.starting || !h.staleSince) return false;
  const age = now - Date.parse(h.staleSince);
  return age >= 0 && age < QUIET_RESTART_MS;
}

// The forges as the page words them: a quiet restart reads as an ordinary
// reachable forge, with no cause, no age and nothing to chip. Only for what is
// drawn and said. A lock on an action keeps reading the health as sent, since
// the forge has still not been asked.
export function quietRestart<F extends StartingHealth>(
  forges: readonly F[] | undefined,
  now = Date.now(),
): F[] {
  return (forges ?? []).map((f) => {
    if (!isQuietRestart(f, now)) return f;
    const {
      starting: _starting,
      startingReason: _startingReason,
      cause: _cause,
      staleSince: _staleSince,
      rowsReadAt: _rowsReadAt,
      ...rest
    } = f;
    return { ...rest, reachable: true } as F;
  });
}

// The forges as the health bar, the live region and the causes are told them:
// each marked for a fresh read against the snapshot's own time (#6823), then a
// quiet restart read as an ordinary forge. One place, so every page words a
// snapshot the way the status details do.
export function healthFacts<F extends StartingHealth>(
  forges: readonly F[] | undefined,
  generatedAt: string | null | undefined,
  now = Date.now(),
): F[] {
  return quietRestart(
    (forges ?? []).map((f) => markFreshRead(f, generatedAt)),
    now,
  );
}

// The forges for the live control: as `healthFacts` words them, each marked
// when its outage is only the first refresh after a restart still running
// (`isStartupGap`), so the control reads what the details read.
export function liveFacts<F extends StartingHealth>(data: {
  forges?: readonly F[];
  generatedAt?: string | null;
  recentlyStarted?: boolean;
}): (F & { startupGap: boolean })[] {
  return healthFacts(data.forges, data.generatedAt).map((f) => ({
    ...f,
    startupGap: isStartupGap(f, data.recentlyStarted),
  }));
}

// Whether the forge gets a chip under the header (#3681). A reachable forge
// with current rows and budget left has nothing to act on, so it draws none;
// the page's own fresh rows and "updated" time already show it answered.
// An outage draws none either (#3719): the status details say it once. A forge that
// is rate limited as well is not called unreachable, so it keeps its chip.
export function needsChip(h: StartingHealth, rateLimited: boolean): boolean {
  if (h.starting || h.cause === 'slow') return true;
  if (isUnreachable(h)) return rateLimited;
  return !!h.staleSince || rateLimited;
}

// A read this young, next to the snapshot that reports it, is current: the
// forge answered a moment ago, whatever the last full refresh did (#6823).
const FRESH_READ_MS = 60_000;

// Marks a forge whose freshest read is under a minute older than the snapshot
// that reports it. Decided once, when the snapshot arrives, from the snapshot's
// own time and never from the clock, so the wording of an unchanged snapshot
// does not flip as the page ticks. A forge that doesn't qualify is returned
// as it is.
export function markFreshRead<F extends { freshestReadAt?: string }>(
  f: F,
  generatedAt: string | null | undefined,
): F {
  if (!f.freshestReadAt || !generatedAt) return f;
  const age = Date.parse(generatedAt) - Date.parse(f.freshestReadAt);
  return age >= 0 && age < FRESH_READ_MS ? ({ ...f, freshRead: true } as F) : f;
}

// The full refresh failed and something of the forge has been read since, so
// it is not called unreachable (#6364). `staleRepoCount` has no say: the server
// counts only what it still holds an earlier answer of. `freshRead` is a read
// under a minute older than its snapshot (#6823): it settles the same for a
// failure the server kinds as unreachable, since the forge has just answered.
// A failure with no kind, a bad token or instance URL, and an upstream error
// keep their own wording.
function isRefreshOnly(h: {
  errorKind?: string;
  staleSince?: string;
  freshestReadAt?: string;
  freshRead?: boolean;
}): boolean {
  if (!h.staleSince || !h.freshestReadAt) return false;
  if (
    h.freshRead &&
    (h.errorKind === 'unknown' || h.errorKind === 'unreachable')
  )
    return true;
  return (
    h.errorKind === 'unknown' &&
    Date.parse(h.freshestReadAt) > Date.parse(h.staleSince)
  );
}

// The state a forge's chip and spoken sentence name. A slow forge is still
// reachable, so its cause is read before reachability.
function stateWords(h: StartingHealth): string {
  if (h.starting) return isReconnecting(h) ? 'being read again' : 'starting up';
  if (h.cause === 'slow') return 'slow to answer';
  if (!isUnreachable(h)) return 'reachable';
  if (isRefreshOnly(h)) return 'full refresh failed';
  return h.errorKind === 'rate_limited' ? 'rate limited' : 'unreachable';
}

export function chipLabel(name: string, h: StartingHealth): string {
  return `${name} ${stateWords(h)}`;
}

// What the health live region says for one forge, before any budget text.
export function healthSentence(name: string, h: StartingHealth): string {
  return `${name} ${stateWords(h)}`;
}

// When the rows the chip's line talks about were read, absent when there is
// no age to give.
export function rowsAgeSince(h: StartingHealth): string | undefined {
  if (h.starting) return h.staleSince;
  return h.cause === 'slow' ? h.rowsReadAt : h.staleSince;
}

// The plain line beside the chip saying the rows are old, or null when the
// rows are current. `ago` is the formatted age.
export function staleNote(h: StartingHealth, ago: string): string | null {
  if (h.starting)
    return `${isReconnecting(h) ? 'Being read again' : 'Starting up'}, showing data from ${ago}`;
  if (h.cause === 'slow' && h.rowsReadAt)
    return `Slow to answer, showing data from ${ago}`;
  if (isUnreachable(h) && h.staleSince) return `Showing data from ${ago}`;
  return null;
}

// The chip's class, from the same state as its label.
export function chipClass(h: StartingHealth): string {
  if (h.starting) return 'forge-health starting';
  if (h.cause === 'slow') return 'forge-health slow';
  return isUnreachable(h) ? 'forge-health unreachable' : 'forge-health';
}

// Stale rows split by why they are old: their forge is still starting up (the
// saved rows of the last run) or its fetch failed. Rows of a quiet restart
// are in neither.
export function splitStaleRows<R extends { forge: string }>(
  rows: readonly R[],
  forges: readonly StartingHealth[] | undefined,
  now = Date.now(),
): { starting: R[]; outage: R[] } {
  const startingForges = new Set(
    (forges ?? []).filter((f) => f.starting).map((f) => f.forge),
  );
  // Saved rows that are only moments old say nothing (#5995).
  const quiet = new Set(
    (forges ?? []).filter((f) => isQuietRestart(f, now)).map((f) => f.forge),
  );
  const shown = rows.filter((r) => !quiet.has(r.forge));
  return {
    starting: shown.filter((r) => startingForges.has(r.forge)),
    outage: shown.filter((r) => !startingForges.has(r.forge)),
  };
}
