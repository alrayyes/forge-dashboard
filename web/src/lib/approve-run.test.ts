/// <reference types="bun" />
import { afterEach, describe, expect, test } from 'bun:test';
import {
  approvalCovers,
  approveRun,
  compareUrl,
  type HeldRun,
  heldRuns,
  stillAsked,
} from './approve-run';
import type { Check } from './data/pipeline-checks';

const held = (over: Partial<Check>): Check => ({
  name: 'CI',
  status: 'completed',
  conclusion: 'action_required',
  url: '',
  approvable: true,
  runId: 7,
  headSha: '3f9c2ab111111111111111111111111111111111',
  ...over,
});

describe('heldRuns', () => {
  test('is one entry per run the server marks approvable', () => {
    expect(
      heldRuns([
        held({ headOwner: 'contributor' }),
        held({ name: 'Preview', runId: 9 }),
        held({ name: 'CI' }),
      ]),
    ).toEqual([
      {
        runId: 7,
        label: 'CI',
        headSha: '3f9c2ab111111111111111111111111111111111',
        headOwner: 'contributor',
        jobs: [],
      },
      {
        runId: 9,
        label: 'Preview',
        headSha: '3f9c2ab111111111111111111111111111111111',
        headOwner: undefined,
        jobs: [],
      },
    ]);
  });

  test('a job waiting for a deployment review names the run page', () => {
    const runs = heldRuns([
      held({ jobId: 5, url: 'https://forge.example/a/b/actions/runs/7/job/5' }),
    ]);

    expect(runs[0].deploymentUrl).toBe(
      'https://forge.example/a/b/actions/runs/7',
    );
  });

  test('keeps every job of a run that waits for a review', () => {
    const runs = heldRuns([held({ jobId: 5 }), held({ jobId: 6 })]);

    expect(runs.map((r) => r.jobs)).toEqual([[5, 6]]);
  });

  test('offers nothing for a held check the server does not mark', () => {
    expect(heldRuns([held({ approvable: undefined })])).toEqual([]);
  });

  test('offers nothing without a run id and a commit to pin', () => {
    expect(
      heldRuns([held({ runId: undefined }), held({ headSha: undefined })]),
    ).toEqual([]);
  });

  test('tells two runs of one name apart', () => {
    const runs = heldRuns([held({}), held({ runId: 9 })]);

    expect(runs.map((r) => r.label)).toEqual(['CI (id 7)', 'CI (id 9)']);
  });

  test("prefers the run's workflow name", () => {
    expect(heldRuns([held({ name: 'x', runName: 'Deploy' })])[0].label).toBe(
      'Deploy',
    );
  });
});

const run = (over: Partial<HeldRun>): HeldRun => ({
  runId: 7,
  label: 'CI',
  headSha: 'abc',
  headOwner: undefined,
  jobs: [],
  ...over,
});
const deployment = (jobs: number[]) =>
  run({ deploymentUrl: 'https://forge.example/run', jobs });

describe('stillAsked', () => {
  test('is the same kind of run at the same commit', () => {
    expect(stillAsked(run({}), [run({})])).toBe(true);
  });

  test.each([
    ['gone', []],
    ['at another commit', [run({ headSha: 'def' })]],
    ['now a deployment', [deployment([5])]],
  ])('is not a run that is %s', (_, held) => {
    expect(stillAsked(run({}), held)).toBe(false);
  });
});

describe('approvalCovers', () => {
  test('covers the jobs that were waiting, and fewer of them', () => {
    expect(approvalCovers(deployment([5, 6]), deployment([6]))).toBe(true);
  });

  test('does not cover a later gate, or another commit', () => {
    expect(approvalCovers(deployment([5]), deployment([6]))).toBe(false);
    expect(approvalCovers(run({}), deployment([6]))).toBe(false);
    expect(approvalCovers(run({}), run({ headSha: 'def' }))).toBe(false);
  });
});

describe('compareUrl', () => {
  const repo = 'https://forge.example/acme/widgets';

  test('compares a fork head against the base branch', () => {
    expect(
      compareUrl(repo, { base: 'release/1.x', sha: 'abc', headOwner: 'them' }),
    ).toBe(`${repo}/compare/release/1.x...them:abc`);
  });

  test('compares a same-repository head without an owner', () => {
    expect(compareUrl(repo, { base: 'main', sha: 'abc' })).toBe(
      `${repo}/compare/main...abc`,
    );
  });

  test('encodes what would cut the address short', () => {
    expect(compareUrl(repo, { base: 'a#b', sha: 'abc' })).toBe(
      `${repo}/compare/a%23b...abc`,
    );
  });

  test('links the commit itself where there is no base to compare', () => {
    expect(compareUrl(repo, { sha: 'abc' })).toBe(`${repo}/commit/abc`);
  });
});

describe('approveRun', () => {
  const real = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = real;
  });
  const answer = (res: Response) => {
    const sent: { url: string; body: unknown }[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init?.body)) });
      return res;
    }) as typeof fetch;
    return sent;
  };
  const target = { forge: 'github', fullName: 'acme/widgets', number: 42 };

  test('sends the run and the commit the person saw', async () => {
    const sent = answer(new Response(null, { status: 204 }));

    await approveRun(target, 7, 'abc');

    expect(sent).toEqual([
      {
        url: '/api/v1/checks/approve-run',
        body: { ...target, runId: 7, expectedHeadSha: 'abc' },
      },
    ]);
  });

  test("throws the server's code and message when refused", async () => {
    answer(
      new Response(
        JSON.stringify({ code: 'head_moved', message: 'New commits.' }),
        { status: 409 },
      ),
    );

    await expect(approveRun(target, 7, 'abc')).rejects.toMatchObject({
      status: 409,
      code: 'head_moved',
      message: 'New commits.',
    });
  });
});
