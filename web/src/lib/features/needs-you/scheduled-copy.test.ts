/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { scheduledCopyStatus, scheduledDetails } from './scheduled-copy';

// What "Copy error details" puts on the clipboard for a failed scheduled run,
// and the sentence it says (#8855). Dummy data only.

const run = {
  forge: 'github',
  fullName: 'octo-demo/gadgets',
  workflow: 'nightly.yml',
  url: 'https://example.com/octo-demo/gadgets/actions/runs/12',
  commit: '0123456789abcdef0123456789abcdef01234567',
  at: '2026-12-27T02:14:09Z',
};

const HEADER = [
  'Scheduled run of nightly.yml failed.',
  'Forge: GitHub',
  'Repository: octo-demo/gadgets',
  'Workflow: nightly.yml',
  'Run: https://example.com/octo-demo/gadgets/actions/runs/12',
  'Commit: 0123456789abcdef0123456789abcdef01234567',
  'Finished: 2026-12-27T02:14:09Z',
].join('\n');

const job = (jobId: number, name = `job-${jobId}`) => ({ jobId, name });

type Answer = { status?: number; body?: unknown };
// Answers the job list, then each log by its jobId.
function server(list: Answer, logs: Record<number, Answer> = {}) {
  const asked: string[] = [];
  let open = 0;
  let most = 0;
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost');
    asked.push(url.pathname + url.search);
    const isLog = url.pathname.endsWith('/log');
    const a = isLog ? logs[Number(url.searchParams.get('jobId'))] : list;
    if (isLog) {
      most = Math.max(most, ++open);
      await Bun.sleep(1);
      open--;
    }

    return new Response(JSON.stringify(a?.body ?? {}), {
      status: a?.status ?? 200,
    });
  }) as typeof fetch;

  return { fetchImpl, asked, most: () => most };
}

const log = (text: string, truncated = false): Answer => ({
  body: { text, truncated },
});

const copied = async (s: ReturnType<typeof server>) => {
  const details = await scheduledDetails(run, 'GitHub', s.fetchImpl);

  return {
    text: details.prepared.text,
    said: scheduledCopyStatus('copied', details, 'GitHub', true),
    details,
  };
};

describe('every failed job read', () => {
  const s = server(
    { body: { jobs: [job(1, 'test'), job(2, 'lint')] } },
    { 1: log('boom'), 2: log('bang') },
  );

  test('copies the run and each job output, and says Copied', async () => {
    const got = await copied(s);

    expect(got.text).toBe(`${HEADER}\n\nJob: test\nboom\n\nJob: lint\nbang`);
    expect(got.said).toBe('Copied');
  });

  test('asks for the run by forge, repository and workflow', async () => {
    const own = server({ body: { jobs: [] } });

    await copied(own);

    expect(own.asked[0]).toBe(
      '/api/v1/checks/scheduled-run?forge=github&fullName=octo-demo%2Fgadgets&workflow=nightly.yml',
    );
  });
});

test('names the finished attempt when reading a job log', async () => {
  const s = server(
    {
      body: {
        jobs: [{ ...job(1), attempt: 2, completedAt: '2026-12-27T02:14:00Z' }],
      },
    },
    { 1: log('x') },
  );

  await copied(s);

  expect(s.asked[1]).toContain('attempt=2&finishedAt=');
});

describe('more than five failed jobs', () => {
  const jobs = [1, 2, 3, 4, 5, 6, 7].map((n) => job(n));
  const s = server(
    { body: { jobs } },
    Object.fromEntries(jobs.map((j) => [j.jobId, log('x')])),
  );

  test('reads five, two at a time, and says in the copy and the status how many were left out', async () => {
    const got = await copied(s);

    expect(got.text).toEndWith('\n\n2 more failed jobs were left out.');
    expect(got.said).toBe('Copied. 2 more failed jobs were left out.');
    expect(s.asked.filter((u) => u.includes('/log'))).toHaveLength(5);
    expect(s.most()).toBe(2);
  });
});

describe("one job's output can't be read", () => {
  const s = server(
    { body: { jobs: [job(1, 'test'), job(2, 'lint'), job(3, 'build')] } },
    { 1: log('boom'), 2: { status: 403 }, 3: log('bang') },
  );

  test('keeps the others and says why under that job', async () => {
    const got = await copied(s);

    expect(got.text).toContain(
      "Job: lint\nOutput not included: The GitHub credential can't read this output.",
    );
    expect(got.said).toBe(
      "Copied. Output of 1 of 3 jobs wasn't included: The GitHub credential can't read this output.",
    );
  });
});

describe('two jobs fail to read for different reasons', () => {
  const s = server(
    { body: { jobs: [job(1), job(2), job(3)] } },
    { 1: log('boom'), 2: { status: 403 }, 3: { status: 404 } },
  );

  test("doesn't give one reason for both", async () => {
    const got = await copied(s);

    expect(got.said).toBe(
      "Copied. Output of 2 of 3 jobs wasn't included. Each job's entry says why.",
    );
    expect(got.text).toContain('GitHub has no output for this check.');
    expect(got.text).toContain("credential can't read this output.");
  });
});

describe('no output can be read', () => {
  test('copies the facts and each reason', async () => {
    const s = server(
      { body: { jobs: [job(1, 'test')] } },
      { 1: { status: 403 } },
    );

    const got = await copied(s);

    expect(got.said).toBe(
      "Copied the run's details without its output. The GitHub credential can't read this output.",
    );
    expect(got.text).toStartWith(
      `${HEADER}\n\nJob: test\nOutput not included:`,
    );
  });

  test.each([
    [
      'a run with no failed job',
      { body: { jobs: [], reason: 'This run has no failed job to read.' } },
      'This run has no failed job to read.',
    ],
    [
      'a refused job list',
      { status: 403 },
      "The GitHub credential can't read this output.",
    ],
    [
      'a run no longer listed',
      { status: 404 },
      'This run is no longer listed as failed.',
    ],
    [
      'a forge that did not answer',
      { status: 502 },
      "Couldn't load the output: GitHub didn't answer (502).",
    ],
  ])('%s: copies the facts and says why', async (_, list, why) => {
    const got = await copied(server(list));

    expect(got.text).toBe(`${HEADER}\nOutput not included: ${why}`);
    expect(got.said).toBe(
      `Copied the run's details without its output. ${why}`,
    );
  });
});

test.each([
  ['the job list', server({ status: 401 })],
  ['a job log', server({ body: { jobs: [job(1)] } }, { 1: { status: 401 } })],
])('a session that ended at %s copies nothing', async (_, s) => {
  const details = await scheduledDetails(run, 'GitHub', s.fetchImpl);

  expect(details.prepared.text).toBe('');
  expect(scheduledCopyStatus('nothing', details, 'GitHub', true)).toBe(
    'Nothing was copied. Your session ended. Sign in again.',
  );
});

test('a cut output says so', async () => {
  const s = server({ body: { jobs: [job(1)] } }, { 1: log('x', true) });

  expect((await copied(s)).said).toStartWith('Copied the last 256 KB');
});

test('leaves out the lines the run has no value for', async () => {
  const s = server({ body: { jobs: [], reason: 'No job.' } });

  const details = await scheduledDetails(
    { ...run, url: null, commit: '', at: null },
    'GitHub',
    s.fetchImpl,
  );

  expect(details.prepared.text).not.toMatch(/^(Run|Commit|Finished):/m);
});

describe('the clipboard is refused', () => {
  const s = server({ body: { jobs: [], reason: 'No job.' } });

  test.each([
    [true, 'press Ctrl+C (Cmd+C on a Mac) to copy them.'],
    [false, 'touch and hold them, then choose Copy.'],
  ])('with a keyboard %p, says how to copy by hand', async (keyboard, how) => {
    const details = await scheduledDetails(run, 'GitHub', s.fetchImpl);

    expect(scheduledCopyStatus('selected', details, 'GitHub', keyboard)).toBe(
      `Couldn't copy automatically. The details are selected below: ${how} No job.`,
    );
  });
});
