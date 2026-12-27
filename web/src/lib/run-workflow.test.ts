import { afterEach, describe, expect, test } from 'bun:test';
import {
  acceptedText,
  readWorkflows,
  type WorkflowInput,
} from './run-workflow';
import {
  inputProblems,
  keepValues,
  refusalText,
  requestInputs,
  startRun,
  startValues,
} from './run-workflow-form';

const inputs: WorkflowInput[] = [
  { name: 'env', type: 'choice', required: true, options: ['a', 'b'] },
  {
    name: 'level',
    type: 'choice',
    required: false,
    default: 'b',
    options: ['a', 'b'],
  },
  { name: 'date', type: 'string', required: true },
  { name: 'note', type: 'string', required: false },
  { name: 'dry_run', type: 'boolean', required: false, default: 'true' },
  { name: 'force', type: 'boolean', required: true },
];

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const answer = (status: number, body?: unknown) => {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
    });
  }) as typeof fetch;
  return calls;
};

describe('the form', () => {
  test('starts from each input default, a choice without one at nothing', () => {
    expect(startValues(inputs)).toEqual({
      env: '',
      level: 'b',
      date: '',
      note: '',
      dry_run: 'true',
      force: 'false',
    });
  });

  test('names every required input left empty, never a checkbox', () => {
    expect(inputProblems(inputs, startValues(inputs))).toEqual({
      env: 'Choose a value for env',
      date: 'Enter a value for date',
    });
  });

  test('has nothing to say once they are filled', () => {
    const values = { ...startValues(inputs), env: 'a', date: '2026-01-02' };
    expect(inputProblems(inputs, values)).toEqual({});
  });

  test('leaves an empty optional input to the forge', () => {
    const values = { ...startValues(inputs), env: 'a', date: 'today' };
    expect(requestInputs(inputs, values)).toEqual({
      env: 'a',
      level: 'b',
      date: 'today',
      dry_run: 'true',
      force: 'false',
    });
  });

  test('keeps what was typed when the inputs are read again', () => {
    const typed = { env: 'b', date: 'today', level: 'a' };
    const next: WorkflowInput[] = [
      { name: 'env', type: 'choice', required: true, options: ['a'] },
      { name: 'date', type: 'string', required: true },
      { name: 'new', type: 'string', required: false, default: 'x' },
    ];
    // 'b' is no longer offered, so env starts over.
    expect(keepValues(next, typed)).toEqual({
      env: '',
      date: 'today',
      new: 'x',
    });
  });
});

describe('what is said', () => {
  const refused = Object.assign(new Error('No ref found for: x'), {
    code: 'forge_refused' as const,
  });

  test('prefixes the forge only for its own words', () => {
    expect(refusalText(refused, 'GitHub')).toBe(
      'GitHub refused: No ref found for: x',
    );
    const ours = Object.assign(new Error('Slow down.'), {
      code: 'rate_limited' as const,
    });
    expect(refusalText(ours, 'GitHub')).toBe('Slow down.');
  });

  test('says what was asked for', () => {
    expect(acceptedText('Forgejo', 'Nightly', 'main')).toBe(
      'Asked Forgejo to run Nightly on main. It shows here once it starts.',
    );
  });
});

describe('readWorkflows', () => {
  test('asks for the repository on the branch', async () => {
    const calls = answer(200, { workflows: [], canRun: true });
    await readWorkflows('github', 'o/r', 'feat/a&b');
    expect(calls[0]?.url).toBe(
      '/api/v1/workflows?forge=github&fullName=o%2Fr&ref=feat%2Fa%26b',
    );
  });

  test('leaves the ref out when none is known', async () => {
    const calls = answer(200, { workflows: [], canRun: true });
    await readWorkflows('github', 'o/r', '');
    expect(calls[0]?.url).toBe('/api/v1/workflows?forge=github&fullName=o%2Fr');
  });

  test('has nothing to offer for a repository it does not track', async () => {
    answer(404, { error: 'untracked' });
    expect(await readWorkflows('github', 'o/r', '')).toEqual({
      workflows: [],
      canRun: false,
    });
  });

  test('rejects with the server message when the read fails', async () => {
    answer(502, { error: 'x', code: 'forge_error', message: 'No answer.' });
    await expect(readWorkflows('github', 'o/r', '')).rejects.toThrow(
      'No answer.',
    );
  });

  test('rejects an answer that is not the list', async () => {
    answer(200, { nope: true });
    await expect(readWorkflows('github', 'o/r', '')).rejects.toThrow(
      "The server's answer couldn't be read.",
    );
  });

  test('says the server could not be reached', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(readWorkflows('github', 'o/r', '')).rejects.toThrow(
      "Couldn't reach the server.",
    );
  });
});

describe('startRun', () => {
  const run = {
    forge: 'github',
    fullName: 'o/r',
    workflow: 'n.yml',
    ref: 'main',
    inputs: { a: 'b' },
  };

  test('posts the run and resolves once accepted', async () => {
    const calls = answer(204);
    expect(await startRun(run)).toEqual({ ok: true });
    expect(calls[0]?.url).toBe('/api/v1/workflows/run');
    expect(JSON.parse(calls[0]?.init?.body as string)).toEqual(run);
  });

  test('gives a field error back as the server worded it', async () => {
    answer(400, { error: 'ref must name a branch or tag', field: 'ref' });
    expect(await startRun(run)).toEqual({
      ok: false,
      field: 'ref',
      message: 'ref must name a branch or tag',
    });
  });

  test('gives a refusal back with its code', async () => {
    answer(403, {
      error: 'x',
      code: 'forge_refused',
      message: 'No ref found for: main',
    });
    const res = await startRun(run);
    expect(res).toMatchObject({ ok: false, code: 'forge_refused' });
  });

  test('says the server could not be reached', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await startRun(run)).toMatchObject({
      ok: false,
      message: "Couldn't reach the server.",
    });
  });
});
