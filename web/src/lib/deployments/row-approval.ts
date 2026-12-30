// What a waiting row may approve, and what stands there when it may not. The
// server says who may (#9117); this only words its answer.

import type { HeldRun } from '#lib/approve-run.js';
import { listed } from '#lib/features/needs-you/index.js';
import { forgeLabelOf } from '#lib/forges.js';
import type { DeploymentRow } from './deployments.js';

const approvalAttempt = (row: DeploymentRow) =>
  row.state === 'approval' ? row.deployment : null;

/** The run a row's Approve asks about, or null where it has none. */
export function heldRunOf(row: DeploymentRow): HeldRun | null {
  const attempt = approvalAttempt(row);
  if (!attempt?.canApprove || attempt.runId === undefined) return null;
  return {
    runId: attempt.runId,
    label: listed(attempt.environments ?? [row.environment]),
    headSha: attempt.fullSha,
    headOwner: undefined,
    // What makes the question a deployment's, so a run without a page of its
    // own still needs somewhere to look.
    deploymentUrl: attempt.runUrl ?? row.historyUrl ?? row.repoUrl,
    jobs: [],
  };
}

export type Refusal = { text: string; href?: string; link?: string };

const REFUSALS: Record<
  NonNullable<DeploymentRow['deployment']['cannotApprove']>,
  (forge: string) => Refusal
> = {
  not_reviewer: () => ({ text: 'You’re not one of its reviewers.' }),
  no_linked_account: (forge) => ({
    text: `Your ${forge} account isn’t linked.`,
    href: '/account.html#linked-accounts',
    link: 'Link it on Account',
  }),
  missing_permission: (forge) => ({
    text: `The ${forge} App may not write deployments.`,
    href: '/settings.html#connections',
    link: 'Allow it in Settings',
  }),
};

export function refusalOf(row: DeploymentRow): Refusal | null {
  const why = approvalAttempt(row)?.cannotApprove;
  return why ? REFUSALS[why](forgeLabelOf(row.forge)) : null;
}

/** The waiting rows that approving `asked` deploys to, itself among them. */
export function rowsDeployedBy(
  rows: readonly DeploymentRow[],
  asked: DeploymentRow,
): DeploymentRow[] {
  const { runId, fullSha, environments } = asked.deployment;
  return rows.filter(
    (row) =>
      row.forge === asked.forge &&
      row.fullName === asked.fullName &&
      row.state === 'approval' &&
      row.deployment.runId === runId &&
      row.deployment.fullSha === fullSha &&
      (environments ?? [asked.environment]).includes(row.environment),
  );
}
