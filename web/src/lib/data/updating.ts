// When the dashboard says "Updating. Back in a moment." (#5739). A restart
// leaves the page with no fresh data for a while, and blaming the forges for
// that sends someone looking for an outage that isn't there. The page says it
// for three things, all of which end by themselves:
//
// - the server told an open stream it is restarting (#5740),
// - the page's own read of the dashboard got no answer or a gateway error,
// - the server answered but says this viewer's first refresh is still running
//   (`firstRefreshDone: false`).
//
// A restart that starts from the saved snapshot sends the flag as true at once,
// so only the first two can show it.

import { BackendStatusError } from '#lib/data/dashboard-read-error.js';
import { firstRefreshPending } from '#lib/data/first-refresh.js';
import type { LockInfo } from '#lib/data/lock-info.js';
import type { ServicePhase } from '#lib/data/service-status.js';

export const UPDATING_MESSAGE = 'Updating. Back in a moment.';
export const STARTING_MESSAGE = 'Starting up. Back in a moment.';
export const RESTARTING_MESSAGE = 'Restarting. Back in a moment.';

// Actions are paused while it shows: a click would reach a server that is on
// its way down. A starting forge's code is the read-only one, so every row
// action already draws nothing for it.
export const UPDATING_LOCK: LockInfo = {
  reason: 'The dashboard is updating. Actions are back in a moment.',
  code: 'forge_starting',
};

export type UpdatingFacts = {
  // The server's restarting event is up.
  restarting: boolean;
  // The last read of the dashboard failed in a way a restart causes.
  readDown: boolean;
  // The latest flag a snapshot carried; undefined when none did.
  firstRefreshDone: boolean | undefined;
  // What the status resource last said; undefined until it has been read.
  phase?: ServicePhase;
};

export function isUpdating(facts: UpdatingFacts): boolean {
  return (
    facts.restarting ||
    facts.readDown ||
    facts.phase === 'starting' ||
    facts.phase === 'stopping' ||
    firstRefreshPending(facts.firstRefreshDone)
  );
}

// The word for what is happening: the server going down says Restarting, a
// server whose first forge reads are not done says Starting up, and the rest
// stays the general Updating.
export function updatingMessage(facts: UpdatingFacts): string {
  if (facts.restarting || facts.phase === 'stopping') return RESTARTING_MESSAGE;
  if (facts.phase === 'starting') return STARTING_MESSAGE;
  return UPDATING_MESSAGE;
}

// A read that got no answer: the network failed (fetch throws a TypeError) or
// the page gave up on it at its own timeout. Or a gateway in front of a
// restarting server answered 502, 503 or 504. Any other answer, including a
// 200 whose body is not JSON, came from a backend that is up, so it is a real
// error.
export function readFailureIsRestart(err: Error, timedOut: boolean): boolean {
  if (timedOut) return true;
  if (err instanceof BackendStatusError)
    return err.status === 502 || err.status === 503 || err.status === 504;
  return err instanceof TypeError;
}

// A restart is over within seconds: the server drains open streams for 5 s
// (`defaultShutdownDrain` in cmd/forge-dashboard/main.go) and its stop grace is
// 10 s more, and a start's first read is held 15 s at most. So a read that
// keeps failing after that is an outage, and the page says so in the real
// error banner, with Retry and with actions open. It gives up after this many
// failed reads in a row, or once this long has passed since the first.
export const UPDATING_MAX_FAILED_READS = 3;
export const UPDATING_MAX_MS = 60_000;

// The run of failed reads behind the banner: how many, and when the first one
// failed.
export type ReadRun = { failures: number; firstFailureAt: number };

export const NO_FAILED_READS: ReadRun = { failures: 0, firstFailureAt: 0 };

// What a read came to: it failed the way a restart does, it failed with a real
// error, or it worked.
export type ReadOutcome = 'restart' | 'other' | 'success';

// Only failures that look like a restart build the run. A read that worked, or
// one the backend answered with a real error, ends it, so a later restart
// counts from one again.
export function nextReadRun(
  run: ReadRun,
  outcome: ReadOutcome,
  now: number,
): ReadRun {
  if (outcome !== 'restart') return NO_FAILED_READS;
  return {
    failures: run.failures + 1,
    firstFailureAt: run.failures === 0 ? now : run.firstFailureAt,
  };
}

export function readDownGaveUp(run: {
  failures: number;
  firstFailureAt: number;
  now: number;
}): boolean {
  return (
    run.failures >= UPDATING_MAX_FAILED_READS ||
    run.now - run.firstFailureAt >= UPDATING_MAX_MS
  );
}

// What one failed read does to the run: whether it looks like a restart,
// whether the page gave up on calling it one, and so whether the read counts
// as down.
export function afterFailedRead(
  run: ReadRun,
  err: Error,
  timedOut: boolean,
  now: number,
): { run: ReadRun; restart: boolean; gaveUp: boolean; readDown: boolean } {
  if (!readFailureIsRestart(err, timedOut))
    return {
      run: nextReadRun(run, 'other', now),
      restart: false,
      gaveUp: false,
      readDown: false,
    };
  const next = nextReadRun(run, 'restart', now);
  const gaveUp = readDownGaveUp({ ...next, now });
  return { run: next, restart: true, gaveUp, readDown: !gaveUp };
}
