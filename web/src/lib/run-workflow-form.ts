// What the "Run a workflow" form holds and what a run answers with. Loaded with
// the form. No DOM here.

import { type ActionCode, readActionFailure } from './action-error';
import type { Loose } from './data/api.js';
import { send, type WorkflowInput } from './run-workflow.js';

export type RunRequest = Loose<'RunWorkflowRequest', { forge: string }>;
export type Values = Record<string, string>;

export type RunResult =
  | { ok: true }
  | { ok: false; message: string; code?: ActionCode; field?: string };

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
