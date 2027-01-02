import { afterEach, beforeEach, expect, test } from 'bun:test';
import { scheduledRunTarget } from './scheduled-run-checks.js';
import type { ScheduledRow } from './scheduled-runs.js';

const realFetch = globalThis.fetch;
const realDocument = globalThis.document;
// The source reads again while the page is visible, which it asks the document.
beforeEach(() => {
  globalThis.document = {
    addEventListener() {},
    removeEventListener() {},
  } as unknown as Document;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  globalThis.document = realDocument;
});

const run = {
  id: 7,
  status: 'failure' as const,
  url: 'https://example.test/run/7',
  commit: 'd98f3c2a1b0e4f5a6c7d',
  startedAt: '2023-11-08T03:00:00Z',
  finishedAt: '2023-11-08T03:06:00Z',
};

const row = {
  forge: 'github',
  fullName: 'acme/shop',
  workflow: 'nightly.yml',
  name: 'Nightly tests',
  state: 'active',
  lastRunStatus: 'run',
  lastRun: run,
  missed: null,
} as unknown as ScheduledRow;

type Message = Parameters<
  Parameters<
    NonNullable<ReturnType<typeof scheduledRunTarget>['source']>['watch']
  >[0]
>[0];

async function firstMessage(response: Response | Error): Promise<Message> {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    if (response instanceof Error) throw response;
    return response;
  }) as unknown as typeof fetch;
  const { source } = scheduledRunTarget({ ...row, lastRun: run });
  let stop = () => {};
  const message = await new Promise<Message>((resolve) => {
    stop = source?.watch(resolve) ?? stop;
  });
  stop();
  expect(asked).toEqual([
    '/api/v1/checks/scheduled-run/checks?forge=github&fullName=acme%2Fshop&workflow=nightly.yml',
  ]);
  return message;
}

test('the subtitle names the repository, workflow, run time and commit', () => {
  const { subtitle } = scheduledRunTarget({ ...row, lastRun: run });
  expect(subtitle).toStartWith('acme/shop · Nightly tests · ');
  expect(subtitle).toContain('2023');
  expect(subtitle).toEndWith(' · d98f3c2');
});

test('a run with no time yet leaves the time out', () => {
  const queued = { ...run, startedAt: null, finishedAt: null };
  expect(scheduledRunTarget({ ...row, lastRun: queued }).subtitle).toBe(
    'acme/shop · Nightly tests · d98f3c2',
  );
});

test('the jobs arrive with the run they belong to', async () => {
  const newer = {
    ...run,
    id: 8,
    status: 'success',
    commit: '0123456789abcdef',
  };
  const checks = [
    { name: 'build', status: 'completed', conclusion: 'success', url: '' },
  ];
  const message = await firstMessage(Response.json({ checks, run: newer }));
  expect(message).toMatchObject({ checks });
  expect(message.heading?.subtitle).toEndWith(' · 0123456');
  expect(message.heading?.pill?.word).toBe('Passed');
});

test('a run with no jobs says why, as the server words it', async () => {
  const message = await firstMessage(
    Response.json({
      checks: [],
      run,
      reason: 'GitHub no longer lists its jobs.',
    }),
  );
  expect(message.heading?.emptyText).toBe('GitHub no longer lists its jobs.');
});

test('a refused read gives the server’s reason', async () => {
  const message = await firstMessage(
    Response.json({ error: 'no scheduled run' }, { status: 404 }),
  );
  expect(message).toEqual({ error: 'no scheduled run' });
});

test('a server that can’t be reached says so', async () => {
  expect(await firstMessage(new Error('down'))).toEqual({
    error: "Couldn't reach the server.",
  });
});

test('an answer that isn’t a job list is not an empty one', async () => {
  expect(await firstMessage(new Response('<html>'))).toEqual({
    error: "The server's answer couldn't be read.",
  });
});
