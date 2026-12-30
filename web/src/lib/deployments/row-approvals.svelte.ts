// Approving from the Deployments tab's rows: one question per row, the send,
// and which rows were approved and not read back yet.

import { tick } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import {
  ApprovalFlow,
  Approved,
  approvedSentence,
  sendApprovals,
} from '#lib/features/needs-you/index.js';
import { forgeLabelOf } from '#lib/forges.js';
import type { DeploymentRow } from './deployments.js';
import { heldRunOf, rowsDeployedBy } from './row-approval.js';

// Outlives the tab, so switching away and back doesn't offer it again.
const approved = new Approved();

const runIdentity = (row: DeploymentRow) => ({
  runId: row.deployment.runId ?? 0,
  label: row.environment,
  headSha: row.deployment.fullSha,
  headOwner: undefined,
  jobs: [],
});

export const isApproved = (row: DeploymentRow) =>
  row.state === 'approval' &&
  approved.has(row.key, runIdentity(row), row.deployment.at);

const sameRun = (a: DeploymentRow, b: DeploymentRow) =>
  a.deployment.runId === b.deployment.runId &&
  a.deployment.fullSha === b.deployment.fullSha &&
  a.deployment.at === b.deployment.at;

async function focusIn(row: Element | null, selector: string) {
  await tick();
  row?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
}

export class RowApprovals {
  #flows = new SvelteMap<string, ApprovalFlow>();
  // The rows a send is out for, as they were when it left.
  #sending = new SvelteMap<string, DeploymentRow>();
  /** What the last approval did, for the tab's live region. */
  said = $state('');

  /**
   * The row to draw. The server lists an approved run as waiting before it
   * answers, which would take the row out of the list its Approve was pressed
   * in, so it keeps its place until the run gets further.
   */
  seen(row: DeploymentRow): DeploymentRow {
    if (row.state !== 'waiting') return row;
    const before = this.#sending.get(row.key);
    if (before && sameRun(before, row)) return before;
    const kept: DeploymentRow = { ...row, state: 'approval' };
    return isApproved(kept) ? kept : row;
  }

  flowOf(row: DeploymentRow) {
    return this.#flows.get(row.key);
  }

  ask(row: DeploymentRow, event: MouseEvent) {
    const run = heldRunOf(row);
    if (!run) return;
    const flow = this.#flows.get(row.key) ?? new ApprovalFlow(row.fullName);
    this.#flows.set(row.key, flow);
    this.said = '';
    flow.ask([run]);
    const opener = event.currentTarget as HTMLElement;
    void focusIn(opener.closest('li'), '.needs-you-yes');
  }

  cancel(row: DeploymentRow, event: MouseEvent) {
    const item = (event.currentTarget as HTMLElement).closest('li');
    this.flowOf(row)?.cancel();
    void focusIn(item, '.dep-approve');
  }

  async approve(
    row: DeploymentRow,
    rows: readonly DeploymentRow[],
    event: MouseEvent,
  ) {
    const item = (event.currentTarget as HTMLElement).closest('li');
    const flow = this.flowOf(row);
    const runs = flow?.take() ?? [];
    if (!flow || !runs.length) return;
    const target = { forge: row.forge, fullName: row.fullName };
    const covered = rowsDeployedBy(rows, row);
    for (const other of covered) this.#sending.set(other.key, other);
    const sent = await sendApprovals(target, runs, row.fullName);
    for (const other of covered) this.#sending.delete(other.key);
    flow.settle(sent.failure);
    if (sent.failure) {
      void focusIn(item, '.dep-approve');
      return;
    }
    for (const other of covered) {
      approved.add(other.key, runIdentity(other), other.deployment.at);
      this.#flows.delete(other.key);
    }
    this.said = approvedSentence(
      covered.map((r) => r.environment),
      row.fullName,
      forgeLabelOf(row.forge),
    );
    void focusIn(item, '.dep-approved');
  }

  /**
   * Keeps every question to what the server lists now, and forgets approvals
   * it no longer lists, so a run that waits again is asked about anew.
   */
  sync(rows: readonly DeploymentRow[]) {
    approved.keep(
      rows
        .filter((row) => row.state === 'approval')
        .map((row) => [row.key, runIdentity(row), row.deployment.at]),
    );
    for (const [key, flow] of this.#flows) {
      const row = rows.find((r) => r.key === key);
      const held = row && !isApproved(row) ? heldRunOf(row) : null;
      flow.sync(held ? [held] : []);
      // A refusal stays on its row, though the row can't be approved now.
      const toSay =
        flow.question || flow.withdrawn || flow.sending || flow.failure;
      if (!row || (!held && !toSay)) this.#flows.delete(key);
    }
  }
}
