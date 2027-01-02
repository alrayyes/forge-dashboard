import { afterEach, beforeEach, expect, test } from 'bun:test';
import { runTarget } from '#lib/run-checks-source.js';
import { deploymentRunTarget } from './deployment-run-checks.js';
import type { DeploymentRow } from './deployments.js';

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

const row = {
  key: 'github:acme/shop:production',
  forge: 'github',
  fullName: 'acme/shop',
  environment: 'production',
  state: 'failed',
  deployment: {
    sha: 'd98f3c2',
    fullSha: 'd98f3c2a1b0e4f5a6c7d',
    at: '2023-11-08T03:00:00Z',
    runId: 7,
    runUrl: 'https://example.test/run/7',
  },
} as unknown as DeploymentRow;

const target = (latest = () => row) =>
  deploymentRunTarget({ row, runId: 7, latest });

type Message = Parameters<
  Parameters<NonNullable<ReturnType<typeof runTarget>['source']>['watch']>[0]
>[0];

async function firstMessage(
  response: Response,
  latest = () => row,
): Promise<Message> {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(url);
    return response;
  }) as unknown as typeof fetch;
  const { source } = runTarget(target(latest));
  let stop = () => {};
  const message = await new Promise<Message>((resolve) => {
    stop = source?.watch(resolve) ?? stop;
  });
  stop();
  expect(asked).toEqual([
    '/api/v1/checks/deployment-run/checks?forge=github&fullName=acme%2Fshop&runId=7',
  ]);
  return message;
}

const run = {
  id: 7,
  url: 'https://example.test/run/7',
  commit: 'd98f3c2a1b0e4f5a6c7d',
};

test('the subtitle names the repository, environment, time and commit', () => {
  const { subtitle, runUrl } = target();
  expect(subtitle).toStartWith('acme/shop · production · ');
  expect(subtitle).toContain('2023');
  expect(subtitle).toEndWith(' · d98f3c2');
  expect(runUrl).toBe('https://example.test/run/7');
});

test('a deployment with no time leaves the time out', () => {
  const deployment = { ...row.deployment, at: undefined };
  expect(
    deploymentRunTarget({
      row: { ...row, deployment },
      runId: 7,
      latest: () => row,
    }).subtitle,
  ).toBe('acme/shop · production · d98f3c2');
});

test('the jobs arrive with the pill the row shows now', async () => {
  const checks = [
    { name: 'build', status: 'completed', conclusion: 'success', url: '' },
  ];
  const message = await firstMessage(Response.json({ checks, run }), () => ({
    ...row,
    state: 'deployed',
  }));
  expect(message).toMatchObject({ checks });
  expect(message.heading?.runId).toBe(7);
  expect(message.heading?.pill?.word).toBe('Deployed');
});

test('a run with no jobs says why, as the server words it', async () => {
  const message = await firstMessage(
    Response.json({ checks: [], run, reason: 'It may have expired.' }),
  );
  expect(message.heading?.emptyText).toBe('It may have expired.');
});

test('a refused read gives the server’s reason', async () => {
  const message = await firstMessage(
    Response.json({ error: 'no such run' }, { status: 404 }),
  );
  expect(message).toEqual({ error: 'no such run' });
});
