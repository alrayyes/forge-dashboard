// Which scheduled workflows were just run by hand from their row. The server
// reports the run some minutes later, so the page holds the press until then.

import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { ScheduledRow } from '#lib/features/scheduled-runs/index.js';

// How long a start is held when its run never shows.
const HOLD_MS = 10 * 60 * 1000;

const GOING = new Set(['queued', 'running', 'awaitingApproval']);

// The run by hand the row had when the next one was asked for.
const started = new SvelteMap<
  string,
  { before: number | null; startedAt: number }
>();

// A row of the tab, or a missed line of Needs you. Both carry the earlier run,
// so a start made on one page holds on the other.
export type HandRunTarget = {
  forge: string;
  fullName: string;
  workflow: string;
} & Pick<ScheduledRow, 'lastRunByHand'>;

const keyOf = (row: HandRunTarget) =>
  [row.forge, row.fullName, row.workflow].join(' ');

// The rows whose start the forge hasn't answered yet, drawer open or not.
const sending = new SvelteSet<string>();

// What the forge said to a start whose drawer was closed before it answered.
const refused = new SvelteMap<string, string>();

export function markHandRunSending(row: HandRunTarget): void {
  refused.delete(keyOf(row));
  sending.add(keyOf(row));
}

export function markHandRunAnswered(
  row: HandRunTarget,
  unheard: string | undefined,
): void {
  sending.delete(keyOf(row));
  if (unheard) refused.set(keyOf(row), unheard);
}

export const isHandRunSending = (row: HandRunTarget): boolean =>
  sending.has(keyOf(row));

export const handRunRefusal = (row: HandRunTarget): string | undefined =>
  refused.get(keyOf(row));

export function markHandRunStarted(row: HandRunTarget): void {
  const before = row.lastRunByHand?.id ?? null;
  started.set(keyOf(row), { before, startedAt: Date.now() });
}

/** Whether a run by hand is on its way, so another isn't offered. */
export function isHandRunStarted(row: HandRunTarget, now: number): boolean {
  const run = row.lastRunByHand;
  if (run && GOING.has(run.status)) return true;
  const mine = started.get(keyOf(row));
  if (!mine || now - mine.startedAt > HOLD_MS) return false;
  return (run?.id ?? null) === mine.before;
}

/** Forgets every start. For tests, which share the module. */
export function resetScheduledHandRuns(): void {
  started.clear();
  sending.clear();
  refused.clear();
}
