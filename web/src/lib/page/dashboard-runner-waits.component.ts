import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// A pull request whose checks only wait, in a repository with no runner online,
// says so on its row and in the pipeline dialog, as a branch does (#8058). The
// real Dashboard over stand-in answers; no server behind it.

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;
const stamp = new Date().toISOString();
const notice = 'No runner is online to take this run.';

const runner = {
  forge: 'github',
  fullName: 'demo-owner/demo-repo',
  name: 'demo-runner-1',
  noRunnerOnline: true,
  offlineSince: stamp,
  url: 'https://example.test/demo-owner/demo-repo/settings/actions/runners',
};
const queued = {
  forge: 'github',
  repo: 'demo-owner/demo-repo',
  number: 1,
  title: 'A queued change',
  url: 'https://example.test/demo-owner/demo-repo/pull/1',
  author: 'demo-user',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  ci: 'pending',
  queuedOnly: true,
  checks: { passed: 0, running: 0, waiting: 2, failed: 0 },
};

let pulls: object[] = [];
let runners: (typeof runner)[] = [];
let runnerReads = 0;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(async () => {
  sessionStorage.clear();
  localStorage.clear();
  teachShippedForges();
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  pulls = [queued];
  runners = [runner];
  runnerReads = 0;
  window.fetch = ((input: RequestInfo | URL) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/offline-runners') {
      runnerReads++;
      return Promise.resolve(json({ runners }));
    }
    if (path === '/api/v1/dashboard')
      return Promise.resolve(
        json({
          generatedAt: stamp,
          forges: [
            {
              forge: 'github',
              reachable: true,
              repoCount: 1,
              capabilities: { ...table.forges.github },
            },
          ],
          repos: [],
          pullRequests: pulls,
          issues: [],
          openIssueCount: 0,
          readIntervalSeconds: 30,
        }),
      );
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 900);
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  resetForgeCapabilities();
});

const row = () => document.querySelector<HTMLElement>('#pr-rows > .row');
const text = () => row()?.textContent?.replace(/\s+/g, ' ') ?? '';

test('a queued row says no runner is online and how long it has waited', async () => {
  await render(Dashboard, { view: 'pulls' });

  await expect
    .poll(text, { timeout: 5000 })
    .toContain(`${notice} Waiting for under a minute.`);
});

test('the pipeline dialog opened from that row says it too', async () => {
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(text, { timeout: 5000 }).toContain(notice);

  await page
    .elementLocator(row()?.querySelector('button.ci-pill') as HTMLElement)
    .click();

  await expect
    .poll(() => document.querySelector('.pipeline-dialog-notice')?.textContent)
    .toBe(notice);
});

test('a repository with a runner online says nothing of runners', async () => {
  runners = [{ ...runner, noRunnerOnline: false }];
  await render(Dashboard, { view: 'pulls' });

  await expect.poll(() => runnerReads, { timeout: 5000 }).toBe(1);
  await expect.poll(text).toContain('Queued');
  expect(text()).not.toContain('No runner');
});

test('a page with nothing queued asks about no runner', async () => {
  pulls = [{ ...queued, ci: 'success', queuedOnly: false }];
  await render(Dashboard, { view: 'pulls' });

  await expect.poll(text, { timeout: 5000 }).toContain('Passed');
  expect(runnerReads).toBe(0);
});
