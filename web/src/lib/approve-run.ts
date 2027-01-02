// "Approve run" in the pipeline checks dialog: lets a run that the forge holds
// for approval start. The server says which checks can be approved
// (`approvable`) and re-checks the head before approving. No DOM here.

import { readActionFailure } from './action-error';
import type { Loose } from './data/api.js';
import type { Check } from './data/pipeline-checks';
import { goToSignIn } from './data/sign-in.js';

export type HeldRun = {
  runId: number;
  // What the person calls the run: unique among the runs heldRuns returns.
  label: string;
  // The commit the run is for, which the approval is pinned to.
  headSha: string;
  // The fork's owner, for the compare link.
  headOwner: string | undefined;
  // Set when the run is a deployment waiting for review: the run's page.
  deploymentUrl?: string;
  // The jobs waiting for a review. A held run has none yet.
  jobs: number[];
};

type ApproveRunBody = Loose<'ApproveRunRequest', { forge: string }>;

// `number` is the pull request; a branch row has none.
export type ApproveTarget = Pick<
  ApproveRunBody,
  'forge' | 'fullName' | 'number'
>;

// What a board tells the dialog so it can offer "Approve run": where to send
// the approval, and where the person reads what they are about to run.
export type ApproveOffer = ApproveTarget & {
  repoUrl: string;
  // The pull request's base branch; a branch row has none.
  base?: string;
};

// Runs of one workflow share a name, so those are told apart by their id.
export function nameApart(runs: HeldRun[]): HeldRun[] {
  const names = runs.map((r) => r.label);
  for (const run of runs) {
    if (names.filter((n) => n === run.label).length > 1)
      run.label = `${run.label} (id ${run.runId})`;
  }

  return runs;
}

export function heldRuns(checks: Check[]): HeldRun[] {
  const runs = new Map<number, HeldRun>();
  for (const check of checks) {
    const { runId, headSha, headOwner } = check;
    if (!check.approvable || !runId || !headSha) continue;
    const known = runs.get(runId);
    if (known) {
      if (check.jobId !== undefined) known.jobs.push(check.jobId);
      continue;
    }
    const label = check.runName || check.name;
    // Only a deployment has a job to name; a held run has none yet.
    const deploymentUrl =
      check.jobId === undefined
        ? undefined
        : check.url.replace(/\/job\/\d+$/, '');
    const jobs = check.jobId === undefined ? [] : [check.jobId];
    runs.set(runId, {
      runId,
      label,
      headSha,
      headOwner,
      deploymentUrl,
      jobs,
    });
  }
  return nameApart([...runs.values()]);
}

// Whether the run a question was asked about is still what the person was
// told: there, at that commit, and still a held run or still a deployment.
export function stillAsked(asked: HeldRun, held: HeldRun[]): boolean {
  return held.some(
    (run) =>
      run.runId === asked.runId &&
      run.headSha === asked.headSha &&
      (run.deploymentUrl === undefined) === (asked.deploymentUrl === undefined),
  );
}

// Whether an approval of `approved` answers what the run waits for now. A run
// can wait again, at a later deployment gate, and that is asked about anew.
export function approvalCovers(approved: HeldRun, now: HeldRun): boolean {
  return (
    approved.headSha === now.headSha &&
    now.jobs.every((job) => approved.jobs.includes(job))
  );
}

// Where the person reads what they are about to run: the pull request's base
// against the held commit, or the commit alone where there is no base (a run on
// the default branch). Both addresses work on every forge the board reads.
export function compareUrl(
  repoUrl: string,
  { base, sha, headOwner }: { base?: string; sha: string; headOwner?: string },
): string {
  if (!base) return `${repoUrl}/commit/${encodeURIComponent(sha)}`;
  const branch = base.split('/').map(encodeURIComponent).join('/');
  const head = headOwner ? `${encodeURIComponent(headOwner)}:${sha}` : sha;

  return `${repoUrl}/compare/${branch}...${head}`;
}

export async function approveRun(
  target: ApproveTarget,
  runId: number,
  expectedHeadSha: string,
): Promise<void> {
  const body: ApproveRunBody = { ...target, runId, expectedHeadSha };
  const res = await fetch('/api/v1/checks/approve-run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 401) {
    goToSignIn();
    throw new Error('Sign in again to approve this run.');
  }
  if (res.status === 204) return;

  throw await readActionFailure(res);
}
