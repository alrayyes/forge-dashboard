// What a waiting approval's line says and offers on Needs you (#9037). No DOM
// here: ApprovalLine draws it and posts the approvals.

import { type HeldRun, nameApart } from '../../approve-run.js';
import type { Schema } from '../../data/api.js';
import { waitingWhat } from '../../row-marks.js';

export type Approval = Schema<'Approval'>;
type Deploying = {
  forge: string;
  fullName: string;
  deploymentApprovals?: Approval[];
};

export const heldRunsOf = (approval: Approval): HeldRun[] =>
  nameApart(
    approval.runs.map((run) => ({
      runId: run.runId,
      label: run.name,
      headSha: run.headSha,
      headOwner: run.headOwner,
      deploymentUrl: run.deployment ? run.url : undefined,
      jobs: [],
    })),
  );

const shaped = (runs: HeldRun[]) =>
  runs.map((r) => ({ deployment: r.deploymentUrl !== undefined }));

// A deployment waiting on any branch or tag is its own line (#9069).
export function deploymentLines<B extends Deploying>(branches: B[]) {
  const lines = branches.flatMap((branch) =>
    (branch.deploymentApprovals ?? []).map((approval) => {
      const run = approval.runs[0];
      const places = listed(run?.environments ?? []);
      const repo = places ? `${places} of ${branch.fullName}` : branch.fullName;
      return {
        branch,
        approval,
        key: `approval:${branch.forge}:${branch.fullName}!${run?.runId}`,
        where: run?.tag ? `${repo} (${run.tag})` : repo,
        runId: run?.runId,
      };
    }),
  );
  // Two waits for the same place would share a name, so their run tells them apart.
  return lines.map((line) =>
    lines.filter((other) => other.where === line.where).length > 1
      ? { ...line, where: `${line.where}, run ${line.runId}` }
      : line,
  );
}

export const approvalTitle = (runs: HeldRun[]) =>
  `${waitingWhat(shaped(runs))} waiting for approval`;

// Several deployments, or a mix with them, are read in the checks panel first.
export function approveLabel(runs: HeldRun[]): string {
  if (runs.length === 1) return 'Approve';
  return runs.some((r) => r.deploymentUrl !== undefined)
    ? 'Review approvals'
    : `Approve all ${runs.length} runs`;
}

export function listed(words: string[]): string {
  const rest = words.slice(0, -1).join(', ');
  return rest ? `${rest} and ${words.at(-1)}` : (words[0] ?? '');
}

export const runNames = (runs: HeldRun[]) => listed(runs.map((r) => r.label));

export const waitingSince = (approval: Approval): string | undefined =>
  approval.runs
    .flatMap((r) => (r.since ? [r.since] : []))
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];

export const approvedSentence = (
  names: string[],
  where: string,
  forge: string,
) =>
  `${listed(names)} ${names.length === 1 ? 'was' : 'were'} approved on ${where}. Waiting for ${forge} to start ${names.length === 1 ? 'it' : 'them'}.`;
