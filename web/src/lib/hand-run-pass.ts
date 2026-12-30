import type { Schema } from './data/api.js';
import { httpHref } from './main-branches.js';
import { effectiveZone, formatTime } from './time.svelte.js';

export type HandRun = Schema<'ScheduleRun'>;

// What a failed scheduled workflow says of a run by hand that passed since
// (#9191). The server sends only a run made after the failure, with the
// branch it was read on.
export function passedByHand(
  run: HandRun | null | undefined,
  now: number = Date.now(),
  zone: string = effectiveZone(),
): { text: string; url: string | null } | null {
  if (run?.status !== 'success' || !run.branch) return null;
  const at = run.finishedAt ?? run.startedAt;
  const when = at ? ` at ${formatTime(at, zone, now)}` : '';
  return {
    text: `A run by hand on ${run.branch} passed${when}.`,
    url: httpHref(run.url),
  };
}
