// Approving from a Needs you line: the question, the send and what came of it.

import { SvelteSet } from 'svelte/reactivity';
import type { ActionRequestError } from '#lib/action-error.js';
import {
  type ApproveTarget,
  approveRun,
  type HeldRun,
  stillAsked,
} from '#lib/approve-run.js';
import { CONFIRM_GUARD_MS } from '#lib/data/confirm-arm.js';
import { listed } from './approvals.js';

// A refusal that stops the rest: the same call would get the same answer.
const STOPS = new Set(['head_moved', 'rate_limited', 'permission']);

const REFUSAL_FRESH_MS = 60_000;

// One line's question and its answer.
export class ApprovalFlow {
  // The runs being asked about, as they were when the person asked.
  question = $state.raw<HeldRun[] | null>(null);
  sending = $state(false);
  failure = $state('');
  withdrawn = $state('');
  #askedAt = 0;
  #failedAt = 0;
  // What the line is about, for words said once it has gone.
  readonly where: string;

  constructor(where: string) {
    this.where = where;
  }

  ask(runs: HeldRun[]) {
    this.question = runs;
    this.failure = '';
    this.withdrawn = '';
    this.#askedAt = Date.now();
  }

  cancel() {
    this.question = null;
  }

  // A run that is no longer what was asked is taken out, so a "Yes" never
  // answers for it. Says whether any was.
  sync(held: HeldRun[]): boolean {
    const asked = this.question;
    if (!asked) return false;
    const still = asked.filter((run) => stillAsked(run, held));
    if (still.length === asked.length) return false;
    const changed = asked.filter((run) => !still.includes(run));
    this.withdrawn = `${listed(changed.map((r) => r.label))} changed while you were asked, so nothing was approved.`;
    this.question = still.length ? still : null;
    // A "Yes" already on its way was for the longer question.
    this.#askedAt = Date.now();
    return true;
  }

  // Keeps the words for what the forge refused.
  settle(failure: string) {
    this.sending = false;
    this.failure = failure;
    this.#failedAt = Date.now();
  }

  // What a line that has gone leaves to be said: nothing was approved, or why
  // the forge refused. A refusal that has been on the line for a while was
  // read there, and the line has gone for some other reason.
  lastWords(): string {
    this.sync([]);
    if (this.failure) {
      return Date.now() - this.#failedAt < REFUSAL_FRESH_MS ? this.failure : '';
    }
    return this.withdrawn && `${this.where}: ${this.withdrawn}`;
  }

  // The runs a "Yes" answers for; none for one pressed as the question
  // appeared.
  take(): HeldRun[] {
    if (!this.question || Date.now() - this.#askedAt < CONFIRM_GUARD_MS)
      return [];
    const runs = this.question;
    this.question = null;
    this.withdrawn = '';
    this.sending = true;
    return runs;
  }
}

// The runs approved from here, until the server stops listing them.
export class Approved {
  #keys = new SvelteSet<string>();

  #key(line: string, run: HeldRun, since: string | undefined) {
    return [line, run.runId, run.headSha, since].join(' ');
  }

  has(line: string, run: HeldRun, since: string | undefined) {
    return this.#keys.has(this.#key(line, run, since));
  }

  add(line: string, run: HeldRun, since: string | undefined) {
    this.#keys.add(this.#key(line, run, since));
  }

  // Forgets what the server no longer lists, so a run that waits again, at a
  // later deployment gate, is asked about anew.
  keep(listedRuns: [string, HeldRun, string | undefined][]) {
    const still = new Set(listedRuns.map((entry) => this.#key(...entry)));
    for (const key of this.#keys) if (!still.has(key)) this.#keys.delete(key);
  }
}

// Sends the runs one after the other. Says which were approved, and the words
// for what wasn't.
export async function sendApprovals(
  target: ApproveTarget,
  runs: HeldRun[],
  where: string,
): Promise<{ approved: HeldRun[]; failure: string }> {
  const approved: HeldRun[] = [];
  const failures: string[] = [];
  let unsent: HeldRun[] = [];
  for (const [at, run] of runs.entries()) {
    try {
      await approveRun(target, run.runId, run.headSha);
      approved.push(run);
    } catch (err) {
      const message = (err as Error).message || 'the forge refused.';
      failures.push(`Couldn’t approve ${run.label} on ${where}: ${message}`);
      if (STOPS.has((err as ActionRequestError).code ?? '')) {
        unsent = runs.slice(at + 1);
        break;
      }
    }
  }
  if (unsent.length) {
    const were = unsent.length === 1 ? 'wasn’t' : 'weren’t';
    failures.push(`${listed(unsent.map((r) => r.label))} ${were} sent.`);
  }

  return { approved, failure: failures.join(' ') };
}
