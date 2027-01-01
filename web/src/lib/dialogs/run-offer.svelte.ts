// Whether the pipeline checks dialog offers "Run a workflow", whether its form
// is open, and what to say once a run was asked for. One per dialog.

import { tick } from 'svelte';
import type RunWorkflow from '../RunWorkflow.svelte';
import {
  acceptedText,
  readWorkflows,
  type Workflows,
} from '../run-workflow.js';

export type RunRepository = { forge: string; fullName: string; ref: string };

export function createRunOffer() {
  let repo = $state.raw<RunRepository | null>(null);
  let list = $state.raw<Workflows | null>(null);
  let problem = $state('');
  let note = $state('');
  let offBoard = $state(false);
  let form = $state.raw<typeof RunWorkflow | null>(null);
  let button = $state.raw<HTMLButtonElement | null>(null);
  // Which opening of the dialog an answer belongs to.
  let visit = 0;

  async function read() {
    const mine = visit;
    const at = repo;
    if (!at) return;
    problem = '';
    try {
      const answer = await readWorkflows(at.forge, at.fullName, at.ref);
      if (mine === visit) list = answer;
    } catch (err) {
      if (mine === visit)
        problem = `Couldn't read this repository's workflows. ${(err as Error).message}`;
    }
  }

  function reset(next: RunRepository | null) {
    visit++;
    repo = next;
    list = null;
    problem = '';
    note = '';
    form = null;
  }

  async function back() {
    form = null;
    await tick();
    button?.focus();
  }

  return {
    get repo() {
      return repo;
    },
    // The server decides who may start a run; with nothing to start, or no
    // permission to, there is no button.
    get workflows() {
      return list?.canRun && list.workflows.length ? list : null;
    },
    get problem() {
      return problem;
    },
    get note() {
      return note;
    },
    get offBoard() {
      return offBoard;
    },
    get form() {
      return form;
    },
    get button() {
      return button;
    },
    set button(el: HTMLButtonElement | null) {
      button = el;
    },
    load(next: RunRepository) {
      reset(next);
      void read();
    },
    reset: () => reset(null),
    retry: () => void read(),
    async show() {
      const mine = visit;
      note = '';
      problem = '';
      try {
        // Loaded on the press: most dialogs are only read.
        const loaded = await import('../RunWorkflow.svelte');
        if (mine === visit) form = loaded.default;
      } catch {
        if (mine === visit)
          problem = "Couldn't open the form. Reload the page.";
      }
    },
    cancel: () => void back(),
    // What the form opened now reports to. Once another dialog is open, its
    // answer is dropped.
    reporter(forgeName: string) {
      const mine = visit;
      return (workflowName: string, ref: string) => {
        if (mine !== visit) return;
        note = acceptedText(forgeName, workflowName, ref);
        offBoard = ref !== repo?.ref;
        void back();
      };
    },
  };
}
