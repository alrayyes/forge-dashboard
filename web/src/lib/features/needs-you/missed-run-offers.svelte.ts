// Which missed scheduled runs can be started from here. The line's own answer
// only says the workflow takes a run by hand; whether this connection may start
// it, on the default branch, is the workflows list's to say (#9057).

import { SvelteMap } from 'svelte/reactivity';
import type { MissedRun } from '#lib/main-branches-scheduled.js';
import { readWorkflows } from '#lib/run-workflow.js';

export function createMissedRunOffers() {
  // The files a repository lets this connection run, on one branch.
  const offered = new SvelteMap<string, string[]>();
  const asked = new Set<string>();
  const keyOf = (run: MissedRun) =>
    [run.forge, run.fullName, run.branch].join(' ');

  async function read(key: string, run: MissedRun) {
    try {
      const answer = await readWorkflows(run.forge, run.fullName, run.branch);
      offered.set(
        key,
        answer.canRun ? answer.workflows.map((w) => w.file) : [],
      );
    } catch {
      // The line keeps its link to the workflow, and a later read asks again.
      asked.delete(key);
    }
  }

  return {
    ask(runs: MissedRun[]) {
      for (const run of runs) {
        const key = keyOf(run);
        if (!run.runByHand.available || asked.has(key)) continue;
        asked.add(key);
        void read(key, run);
      }
    },
    offers: (run: MissedRun) =>
      run.runByHand.available &&
      !!offered.get(keyOf(run))?.includes(run.workflow),
  };
}
