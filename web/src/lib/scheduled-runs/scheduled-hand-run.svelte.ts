// Which scheduled workflows were just run by hand from their row. The server
// reports the run some minutes later, so the page holds the press until then.

import { SvelteMap } from 'svelte/reactivity';
import type { ScheduledRow } from './scheduled-runs.js';

// How long a start is held when its run never shows.
const HOLD_MS = 10 * 60 * 1000;

const GOING = new Set(['queued', 'running', 'awaitingApproval']);

// The run by hand the row had when the next one was asked for.
const started = new SvelteMap<
  string,
  { before: number | null; startedAt: number }
>();

const keyOf = (row: ScheduledRow) =>
  [row.forge, row.fullName, row.workflow].join(' ');

export function markHandRunStarted(row: ScheduledRow): void {
  const before = row.lastRunByHand?.id ?? null;
  started.set(keyOf(row), { before, startedAt: Date.now() });
}

/** Whether a run by hand is on its way, so another isn't offered. */
export function isHandRunStarted(row: ScheduledRow, now: number): boolean {
  const run = row.lastRunByHand;
  if (run && GOING.has(run.status)) return true;
  const mine = started.get(keyOf(row));
  if (!mine || now - mine.startedAt > HOLD_MS) return false;
  return (run?.id ?? null) === mine.before;
}

/** Forgets every start. For tests, which share the module. */
export function resetScheduledHandRuns(): void {
  started.clear();
}
