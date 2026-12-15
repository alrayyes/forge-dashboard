// An on-demand read behind a dialog that fails the way a restart does retries
// by itself instead of showing an error (#7471). One policy for every dialog;
// the dashboard's own read keeps its run counter in updating.ts.
//
// Only reads go through it. A write is never retried: a second POST may do the
// thing twice.
//
// - Retried: 502, 503, 504, a network failure, a timeout (what
//   `readFailureIsRestart` calls a restart).
// - Truncated exponential backoff, 1 s doubling to 8 s, each wait jittered
//   between half and all of it, so open tabs don't retry in step.
// - `Retry-After` is a floor on the wait.
// - About 30 s in all: the server drains streams for 5 s, stops within 10 s
//   more, and holds a start's first read 15 s at most. Past that the last
//   answer or failure comes back and the caller shows its usual error.

import { BackendStatusError } from '../../dashboard-read-error.js';
import { readFailureIsRestart } from './updating.js';

export const READ_RETRY_BUDGET_MS = 30_000;
const BASE_MS = 1000;
const CAP_MS = 8000;

export type RetryEnv = {
  now: () => number;
  random: () => number;
  sleep: (ms: number) => Promise<void>;
};

const realEnv: RetryEnv = {
  now: () => Date.now(),
  random: () => Math.random(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

// The wait before retry `attempt` (0 first): the ceiling doubles up to the cap,
// and `random` (0 to 1) places the wait between half the ceiling and all of it.
export function retryWaitMs(attempt: number, random: number): number {
  const ceiling = Math.min(CAP_MS, BASE_MS * 2 ** attempt);
  return Math.round(ceiling / 2 + (ceiling / 2) * random);
}

// `Retry-After` in seconds or as an HTTP date, in ms; 0 when absent or odd.
function retryAfterMs(res: Response, now: number): number {
  const raw = res.headers.get('Retry-After');
  if (!raw) return 0;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(raw);
  return Number.isNaN(at) ? 0 : Math.max(0, at - now);
}

function failureIsRestart(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return readFailureIsRestart(err, err.name === 'TimeoutError');
}

export async function retryRestartRead(
  read: () => Promise<Response>,
  opts: { env?: RetryEnv; onWaiting?: () => void } = {},
): Promise<Response> {
  const env = opts.env ?? realEnv;
  const started = env.now();
  for (let attempt = 0; ; attempt++) {
    let floor = 0;
    try {
      const res = await read();
      const restart = readFailureIsRestart(
        new BackendStatusError(res.status),
        false,
      );
      if (!restart) return res;
      floor = retryAfterMs(res, env.now());
      const wait = Math.max(retryWaitMs(attempt, env.random()), floor);
      if (env.now() - started + wait > READ_RETRY_BUDGET_MS) return res;
      opts.onWaiting?.();
      await env.sleep(wait);
    } catch (err) {
      if (!failureIsRestart(err)) throw err;
      const wait = retryWaitMs(attempt, env.random());
      if (env.now() - started + wait > READ_RETRY_BUDGET_MS) throw err;
      opts.onWaiting?.();
      await env.sleep(wait);
    }
  }
}
