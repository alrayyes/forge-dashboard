// The scheduled workflows behind the schedule lines on Needs you, read when a
// line is about a schedule (#9440). A read that fails keeps what was read, and
// with nothing read the lines show as they are.

import type { Schema } from '#lib/data/api.js';
import { forgeLabelOf } from '#lib/data/forges.js';
import { pollWhileVisible } from '#lib/data/poll-while-visible.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { SourceTarget } from '#lib/dialogs/index.js';
import type { ScheduleLines } from '#lib/features/needs-you/index.js';
import {
  pillOf,
  rowKey,
  runOpener,
  ScheduledRunFacts,
  staleReason,
} from '#lib/features/scheduled-runs/index.js';
import { httpHref } from '#lib/main-branches.js';
import { noteScheduledRuns } from '#lib/scheduled-rerun.svelte.js';
import { tickingNow } from '#lib/time.svelte.js';

export function createScheduleLines({
  onchecks,
  branchOf = () => '',
}: {
  // Opens the pipeline checks dialog.
  onchecks: (target: SourceTarget) => void;
  branchOf?: (forge: string, fullName: string) => string;
}) {
  let read = $state.raw<Schema<'ScheduledWorkflows'>>();
  let asked = '';
  let newest = 0;

  async function load() {
    const order = ++newest;
    try {
      const res = await fetch('/api/v1/scheduled-workflows', {
        headers: { Accept: 'application/json' },
      });
      if (res.status === 401) return goToSignIn();
      if (!res.ok) return;
      const answer = (await res.json()) as Schema<'ScheduledWorkflows'>;
      // A later read has said more.
      if (order !== newest) return;
      noteScheduledRuns(answer.workflows);
      read = answer;
    } catch {
      // Recorded nowhere: the lines still say what they did.
    }
  }

  const rowOf = (key: string) =>
    read?.workflows.find((row) => rowKey(row) === key);

  const lines: ScheduleLines = {
    of(item) {
      const key = `${item.forge}:${item.fullName}:${item.workflow}`;
      const row = rowOf(key);
      if (!read || !row) return;
      const now = tickingNow();
      return {
        row,
        Facts: ScheduledRunFacts,
        stale: staleReason(
          row,
          forgeLabelOf(row.forge),
          null,
          read.unread ?? [],
          now,
        ),
        pill: pillOf(row),
        runHref: httpHref(row.lastRun?.url ?? '') ?? undefined,
        checks: runOpener(row, {
          onchecks,
          runRef: () => branchOf(row.forge, row.fullName),
          latest: () => rowOf(key),
          onQueued: load,
        }),
      };
    },
    // The server lists a run a while after the forge accepts it.
    reread() {
      for (const ms of [4000, 15_000]) setTimeout(load, ms);
    },
  };

  return {
    ...lines,
    // Reads again whenever what the lines say has changed.
    want(items: unknown[]) {
      const said = items.length ? JSON.stringify(items) : '';
      if (said === asked) return;
      asked = said;
      if (said) void load();
    },
    poll: () =>
      pollWhileVisible(() => {
        if (asked) void load();
      }),
  };
}
