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
import { lockFromActionError } from '#lib/data/forge-lock.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { ScheduledRow } from '#lib/features/scheduled-runs/index.js';

type ScheduledRerunTarget = Loose<
  'ScheduledRerunRequest',
  { forge: string }
> & {
  rerun?: { runId: number } | null;
  // When the failure a Needs you line is about finished.
  at?: string | null;
};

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

// Reruns the Scheduled runs tab last read as on their way. A Needs you line
// can't tell by itself: it lists the finished failure until the rerun ends.
const going = new SvelteMap<string, { runId: number; notedAt: number }>();

const GOING = new Set(['queued', 'running', 'awaitingApproval']);

const keyOf = (t: ScheduledRerunTarget) =>
  [t.forge, t.fullName, t.workflow].join(' ');

/** The run a rerun was asked of. It moves when the forge lists a new attempt. */
export const runSignature = (
  url: string | null | undefined,
  finishedAt: string | null | undefined,
) => `${url ?? ''}|${finishedAt ?? ''}`;

/** Whether the failed run held for a row is being run again right now. */
function isRerunGoing(row: ScheduledRow): boolean {
  const run = row.lastRun;
  return !!run && run.id === row.rerun?.runId && GOING.has(run.status);
}

/** Notes what a read of the scheduled runs says about reruns. */
export function noteScheduledRuns(rows: ScheduledRow[]): void {
  for (const row of rows) {
    const runId = row.rerun?.runId;
    if (runId !== undefined && isRerunGoing(row))
      going.set(keyOf(row), { runId, notedAt: Date.now() });
    else going.delete(keyOf(row));
  }
}

function isNotedGoing(target: ScheduledRerunTarget, now: number): boolean {
  const noted = going.get(keyOf(target));
  if (!noted || noted.runId !== target.rerun?.runId) return false;
  // A failure that finished after the read is the rerun's own, over.
  if (target.at && Date.parse(target.at) > noted.notedAt) return false;
  return now - noted.notedAt <= HOLD_MS;
}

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
    queued:
      isNotedGoing(target, now) ||
      (attempt?.phase === 'queued' && now - attempt.queuedAt <= HOLD_MS),
    sending: attempt?.phase === 'requesting',
    failure: attempt?.phase === 'failed' ? attempt : null,
  };
}

/**
 * What a place showing a row's last run offers: the button, or why there's
 * none. Null facts when the failure the server holds isn't that run.
 */
export function scheduledRerunOffer(
  row: ScheduledRow,
  attempt: ScheduledRerunView,
) {
  const held = row.rerun?.runId === row.lastRun?.id ? row.rerun : null;
  return {
    offer: Boolean(
      held && (held.available || attempt.queued) && !attempt.failure?.blocked,
    ),
    cannot: held && !held.available && !attempt.queued ? held.reason : null,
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
      blocked: err.code === 'permission' || lockFromActionError(err) !== null,
    });
    return;
  }
  attempts.set(key, { phase: 'queued', signature, queuedAt: Date.now() });
  if (onQueued) for (const ms of REREAD_MS) setTimeout(onQueued, ms);
}

/** Forgets every attempt. For tests, which share the module. */
export function resetScheduledReruns(): void {
  attempts.clear();
  going.clear();
}
