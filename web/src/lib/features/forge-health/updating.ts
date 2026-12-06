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

import { BackendStatusError } from '../../dashboard-read-error.js';
import { firstRefreshPending } from '../../first-refresh.js';
import type { LockInfo } from '../../lock-info.js';

export const UPDATING_MESSAGE = 'Updating. Back in a moment.';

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
};

export function isUpdating(facts: UpdatingFacts): boolean {
  return (
    facts.restarting ||
    facts.readDown ||
    firstRefreshPending(facts.firstRefreshDone)
  );
}

// A read that got no answer (a network error or the timeout), or that a proxy
// in front of a restarting server answered with 502, 503 or 504. Any other
// answer came from a backend that is up, so it is a real error.
export function readFailureIsRestart(err: Error, timedOut: boolean): boolean {
  if (timedOut) return true;
  if (err instanceof BackendStatusError)
    return err.status === 502 || err.status === 503 || err.status === 504;
  return true;
}
