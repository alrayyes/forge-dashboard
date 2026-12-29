// "Rerun failed checks" on a failed scheduled run, wherever one is offered: the
// Scheduled runs tab and the Needs you line share what was pressed, so a rerun
// queued on one reads queued on the other.

import { SvelteMap } from 'svelte/reactivity';
import {
  type ActionRequestError,
  isTransientFailure,
  NETWORK_FAILURE,
  readActionFailure,
} from '#lib/action-error.js';
import type { Loose } from '#lib/data/api.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import { lockFromActionError } from '#lib/forge-lock.js';

type ScheduledRerunTarget = Loose<'ScheduledRerunRequest', { forge: string }>;

// How long after the forge accepts a rerun the list is read again: long enough
// for it to show the new attempt. No event says it has started.
const REREAD_MS = [4000, 15_000];

// How long a queued rerun is held, so the same one can't be queued twice.
const HOLD_MS = 10 * 60 * 1000;

type Attempt = { signature: string } & (
  | { phase: 'requesting' }
  | { phase: 'queued'; queuedAt: number }
  | { phase: 'failed'; message: string; passes: boolean; blocked: boolean }
);

const attempts = new SvelteMap<string, Attempt>();

const keyOf = (t: ScheduledRerunTarget) =>
  [t.forge, t.fullName, t.workflow].join(' ');

/** The run a rerun was asked of. It moves when the forge lists a new attempt. */
export const runSignature = (
  url: string | null | undefined,
  finishedAt: string | null | undefined,
) => `${url ?? ''}|${finishedAt ?? ''}`;

export type ScheduledRerunView = {
  queued: boolean;
  sending: boolean;
  // Why the last attempt did not go through. `blocked` means no attempt can.
  failure: { message: string; passes: boolean; blocked: boolean } | null;
};

/** What the control for a run shows now. */
export function scheduledRerunView(
  target: ScheduledRerunTarget,
  signature: string,
  now: number,
): ScheduledRerunView {
  const found = attempts.get(keyOf(target));
  const attempt = found?.signature === signature ? found : undefined;
  return {
    queued: attempt?.phase === 'queued' && now - attempt.queuedAt <= HOLD_MS,
    sending: attempt?.phase === 'requesting',
    failure: attempt?.phase === 'failed' ? attempt : null,
  };
}

// False when the session is gone and the page is on its way to sign in.
async function post(target: ScheduledRerunTarget): Promise<boolean> {
  const res = await fetch('/api/v1/scheduled-workflows/rerun-checks', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      forge: target.forge,
      fullName: target.fullName,
      workflow: target.workflow,
    } satisfies ScheduledRerunTarget),
  });
  if (res.status === 401) {
    goToSignIn();
    return false;
  }
  if (res.status === 204) return true;
  throw await readActionFailure(res);
}

/** Queues the rerun, unless one is already on its way or queued. */
export async function rerunScheduledRun(
  target: ScheduledRerunTarget,
  signature: string,
  onQueued?: () => void,
): Promise<void> {
  const view = scheduledRerunView(target, signature, Date.now());
  if (view.queued || view.sending) return;
  const key = keyOf(target);
  attempts.set(key, { phase: 'requesting', signature });
  try {
    if (!(await post(target))) {
      attempts.delete(key);
      return;
    }
  } catch (error) {
    const err = error as ActionRequestError;
    attempts.set(key, {
      phase: 'failed',
      signature,
      message: err.status === undefined ? NETWORK_FAILURE : err.message,
      passes: isTransientFailure(err) || err.code === 'rate_limited',
      blocked: lockFromActionError(err) !== null,
    });
    return;
  }
  attempts.set(key, { phase: 'queued', signature, queuedAt: Date.now() });
  if (onQueued) for (const ms of REREAD_MS) setTimeout(onQueued, ms);
}

/** Forgets every attempt. For tests, which share the module. */
export function resetScheduledReruns(): void {
  attempts.clear();
}
