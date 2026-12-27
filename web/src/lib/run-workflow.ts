// "Run a workflow" in the pipeline checks dialog: what it needs before the form
// is opened. The server says which workflows exist and whether the connection
// may start them. The form's own part is run-workflow-form.ts, apart so that no
// page loads it first. No DOM here.

import { NETWORK_FAILURE, readActionFailure } from './action-error';
import type { Schema } from './data/api.js';
import { goToSignIn } from './data/sign-in.js';

export type RunnableWorkflow = Schema<'RunnableWorkflow'>;
export type WorkflowInput = RunnableWorkflow['inputs'][number];
export type Workflows = Schema<'RunnableWorkflows'>;
const UNREADABLE = "The server's answer couldn't be read.";

export async function send(url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch {
    throw new Error(NETWORK_FAILURE);
  }
  if (res.status === 401) {
    goToSignIn();
    throw new Error('Your session has expired.');
  }
  return res;
}

// The workflows that can be run by hand, as `ref` declares them (the default
// branch's when it is empty). A repository the dashboard doesn't track has none.
export async function readWorkflows(
  forge: string,
  fullName: string,
  ref: string,
): Promise<Workflows> {
  const query = new URLSearchParams({ forge, fullName });
  if (ref) query.set('ref', ref);
  const res = await send(`/api/v1/workflows?${query}`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) return { workflows: [], canRun: false };
  if (!res.ok) throw await readActionFailure(res);
  const body = (await res.json().catch(() => null)) as Workflows | null;
  if (!Array.isArray(body?.workflows)) throw new Error(UNREADABLE);
  return body;
}

export function acceptedText(
  forgeName: string,
  workflowName: string,
  ref: string,
): string {
  return `Asked ${forgeName} to run ${workflowName} on ${ref}. It shows here once it starts.`;
}
