// Gives the actions back at a rate limit's reset (#732). Locked actions derive
// from the clock (isRateLimited), so all a timer has to do is draw the board
// again at the reset time, drop any lock a 429 left behind, read the snapshot
// and say so once. That read confirms: if the forge still reports an exhausted
// budget with a later reset, the actions lock again.
//
// A running-low row goes at its reset too (#6344). Nothing was locked for it,
// so that one is only drawn again.

import {
  isRateLimited,
  isRunningLow,
  msUntilReset,
} from '../../data/rate-limit.js';
import type { ActionState } from '../../data/wire.js';
import {
  computeRateLimitAlerts,
  type RateLimitAlert,
} from './rate-limit-banner.js';

type Forges = Parameters<typeof computeRateLimitAlerts>[0];

// The budgets worth waiting on: how long until the soonest of their resets
// (null when none is still ahead), and when each spent one resets.
function upcomingResets(forges: Forges) {
  let soonest: number | null = null;
  const spent: number[] = [];
  for (const limit of (forges ?? []).flatMap((f) => f.rateLimits ?? [])) {
    const exhausted = isRateLimited(limit);
    if (!exhausted && !isRunningLow(limit)) continue;
    if (exhausted) spent.push(Date.parse(limit.resetsAt));
    const wait = msUntilReset(limit.resetsAt);
    if (wait !== null && (soonest === null || wait < soonest)) soonest = wait;
  }
  return { soonest, spent };
}

export function createRateLimitReset(deps: {
  forges: () => Forges;
  lockStates: () => Record<string, ActionState>[];
  redraw: (alerts: RateLimitAlert[]) => void;
  read: () => Promise<unknown>;
  done: () => void;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;

  function stop() {
    clearTimeout(timer);
    timer = undefined;
  }

  function schedule() {
    stop();
    const { soonest, spent } = upcomingResets(deps.forges());
    if (soonest === null) return;
    timer = setTimeout(() => {
      if (spent.some((at) => at <= Date.now())) onReset();
      else redraw();
      schedule();
    }, soonest);
  }

  function redraw() {
    deps.redraw(
      computeRateLimitAlerts(deps.forges()).filter(
        (a) => Date.parse(a.resetsAt) > Date.now(),
      ),
    );
  }

  function onReset() {
    for (const state of deps.lockStates()) {
      for (const key of Object.keys(state)) {
        const entry = state[key];
        if (entry.phase === 'locked' && entry.code === 'rate_limited')
          delete state[key];
      }
    }
    redraw();
    // The server blocks a row's actions as it answers (#6348), so only a new
    // read gives them back. Say so once it has; a failed one is left to the
    // poll.
    void deps.read().then(deps.done, () => {});
  }

  return { schedule, stop };
}
