// Opens the pipeline checks dialog on a scheduled row's last run.

import type { SourceTarget } from '#lib/dialogs/index.js';
import ScheduledRerunControl from './ScheduledRerunControl.svelte';
import { scheduledRunTarget } from './scheduled-run-checks.js';
import { type ScheduledRow, scheduleStateOf } from './scheduled-runs.js';

/** Nothing for a row with no run, or with one not known. */
export function runOpener(
  row: ScheduledRow,
  wiring: {
    onchecks: ((target: SourceTarget) => void) | undefined;
    // The branch the run-by-hand form starts on.
    runRef: () => string;
    // The row as last read, for the dialog's rerun control.
    latest: () => ScheduledRow | undefined;
    onQueued: () => void;
  },
): ((opener: HTMLElement) => void) | undefined {
  const { lastRun } = row;
  const { onchecks, runRef, latest, onQueued } = wiring;
  if (!onchecks || !lastRun || scheduleStateOf(row) === 'unknown') return;
  return (opener) =>
    onchecks({
      ...scheduledRunTarget({ ...row, lastRun }),
      opener,
      runRef: runRef(),
      runWorkflow: row.workflow,
      control: { component: ScheduledRerunControl, row: latest, onQueued },
    });
}
