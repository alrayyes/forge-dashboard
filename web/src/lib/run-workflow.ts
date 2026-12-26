// "Run a workflow" in the pipeline checks dialog: which workflows a repository
// offers, what their form holds and what a run answers with. The server says
// which workflows exist and whether the connection may start them. No DOM here.

import {
  type ActionCode,
  NETWORK_FAILURE,
  readActionFailure,
} from './action-error';
import type { Loose, Schema } from './data/api.js';
import { goToSignIn } from './data/sign-in.js';

export type RunnableWorkflow = Schema<'RunnableWorkflow'>;
export type WorkflowInput = RunnableWorkflow['inputs'][number];
export type Workflows = Schema<'RunnableWorkflows'>;
export type RunRequest = Loose<'RunWorkflowRequest', { forge: string }>;
export type Values = Record<string, string>;

export type RunResult =
  | { ok: true }
  | { ok: false; message: string; code?: ActionCode; field?: string };

const UNREADABLE = "The server's answer couldn't be read.";

async function send(url: string, init?: RequestInit): Promise<Response> {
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

export async function startRun(run: RunRequest): Promise<RunResult> {
  try {
    const res = await send('/api/v1/workflows/run', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(run),
    });
    if (res.status === 204) return { ok: true };
    const err = await readActionFailure(res);
    // A rejected field of the request carries its reason in `error`.
    const raw = err.raw as { field?: unknown; error?: unknown } | null;
    if (typeof raw?.field === 'string' && typeof raw.error === 'string')
      return { ok: false, field: raw.field, message: raw.error };
    return { ok: false, code: err.code, message: err.message };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}

const startValue = (input: WorkflowInput): string =>
  input.default ?? (input.type === 'boolean' ? 'false' : '');

export function startValues(inputs: WorkflowInput[]): Values {
  return Object.fromEntries(inputs.map((i) => [i.name, startValue(i)]));
}

// The values to start from once the inputs were read again: what was typed
// stays, unless the input no longer offers it.
export function keepValues(inputs: WorkflowInput[], typed: Values): Values {
  const values = startValues(inputs);
  for (const input of inputs) {
    const value = typed[input.name];
    if (value === undefined) continue;
    if (input.type === 'choice' && !input.options?.includes(value)) continue;
    values[input.name] = value;
  }
  return values;
}

// What to fix before the run is worth sending: each required input left empty.
// The forge checks everything else and its answer is shown as it is.
export function inputProblems(inputs: WorkflowInput[], values: Values): Values {
  const problems: Values = {};
  for (const { name, type, required } of inputs) {
    if (!required || type === 'boolean' || values[name]?.trim()) continue;
    problems[name] =
      type === 'choice'
        ? `Choose a value for ${name}`
        : `Enter a value for ${name}`;
  }
  return problems;
}

// An empty input is left out, so the workflow's own default applies.
export function requestInputs(inputs: WorkflowInput[], values: Values): Values {
  return Object.fromEntries(
    inputs
      .map((i) => [i.name, values[i.name] ?? ''] as const)
      .filter(([, value]) => value !== ''),
  );
}

export function refusalText(
  failure: { message: string; code?: ActionCode },
  forgeName: string,
): string {
  return failure.code === 'forge_refused'
    ? `${forgeName} refused: ${failure.message}`
    : failure.message;
}

export function acceptedText(
  forgeName: string,
  workflowName: string,
  ref: string,
): string {
  return `Asked ${forgeName} to run ${workflowName} on ${ref}. It shows here once it starts.`;
}
