import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';

// The Branches page's two tabs: the address picks one, the title follows it,
// and the Scheduled runs filters are saved beside the branches' own.

const realFetch = window.fetch;
let scheduledReads = 0;

const run = (name: string, conclusion: string) => ({
  forge: 'foundry',
  fullName: 'acme/shop',
  workflow: `${name}.yml`,
  name,
  url: 'https://example.test/wf',
  schedules: [{ cron: '0 3 * * *' }],
  state: 'active',
  dispatchable: false,
  since: '2026-01-01T00:00:00Z',
  nextRunAt: null,
  lastRunStatus: 'run',
  lastRunReadAt: new Date().toISOString(),
  lastRun: {
    id: 1,
    status: conclusion,
    url: 'https://example.test/run/1',
    commit: 'd98f3c2',
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  },
  failingSince: null,
  missed: null,
  rerun: null,
  runByHand: null,
  lastRunByHand: null,
});

beforeEach(async () => {
  scheduledReads = 0;
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/api/v1/checks/scheduled-run/checks'))
      return Promise.resolve(
        Response.json({
          checks: [
            {
              name: 'browser tests',
              status: 'completed',
              conclusion: 'failure',
              url: 'https://example.test/job/1',
            },
          ],
          run: run('nightly', 'failure').lastRun,
        }),
      );
    if (!url.includes('/api/v1/scheduled-workflows'))
      return new Promise<Response>(() => {});
    scheduledReads += 1;
    return Promise.resolve(
      Response.json({
        workflows: [run('backup', 'success'), run('nightly', 'failure')],
        unread: [],
      }),
    );
  }) as typeof fetch;
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: new Date().toISOString(),
      forges: [],
      counts: { failed: 0, running: 0, none: 0, passed: 0, total: 0 },
      branches: [],
    },
  } as never);
  await page.viewport(1280, 900);
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  history.replaceState(history.state, '', location.pathname + location.search);
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

const tab = (name: string) => page.getByRole('tab', { name });
const selected = () =>
  document.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
const rows = () =>
  [...document.querySelectorAll('li.mb-row .mb-subject')].map((s) =>
    s.textContent?.trim(),
  );

test('Branches opens first, and Scheduled runs is read only when opened', async () => {
  await render(Branches);

  await expect.poll(() => selected()?.trim()).toBe('Branches');
  await expect.poll(() => document.title).toBe('Main branches — Forge Board');
  expect(scheduledReads).toBe(0);

  await tab('Scheduled runs').click();

  await expect.poll(() => rows()).toEqual(['nightly', 'backup']);
  expect(location.hash).toBe('#scheduled');
  await expect.poll(() => document.title).toBe('Scheduled runs — Forge Board');
});

test('the address picks the tab, and follows a later change', async () => {
  history.replaceState(history.state, '', '#scheduled');
  await render(Branches);

  await expect.poll(() => rows().length).toBe(2);
  expect(selected()?.trim()).toBe('Scheduled runs');

  location.hash = '#branches';
  await expect.poll(() => selected()?.trim()).toBe('Branches');
});

test('labels the selects under Narrow to', async () => {
  history.replaceState(history.state, '', '#scheduled');
  await render(Branches);
  await expect.poll(() => rows().length).toBe(2);

  await expect.element(page.getByText('Narrow to')).toBeVisible();
});

test('the Scheduled runs filters are saved', async () => {
  history.replaceState(history.state, '', '#scheduled');
  const first = await render(Branches);
  await expect.poll(() => rows().length).toBe(2);
  await page.getByRole('radio', { name: 'Failing 1' }).click();
  await expect.poll(() => rows()).toEqual(['nightly']);
  await first.unmount();

  await render(Branches);

  await expect.poll(() => rows()).toEqual(['nightly']);
  expect(document.cookie).toContain('scheduledStatus');
});

test('a status pill opens the run’s checks and gets the focus back', async () => {
  history.replaceState(history.state, '', '#scheduled');
  await render(Branches);
  await expect.poll(() => rows().length).toBe(2);
  const pill = document.querySelector<HTMLButtonElement>(
    'li.mb-row .ci-slot button',
  );

  pill?.click();

  const dialog = () =>
    document.querySelector<HTMLDialogElement>('#pipeline-dialog[open]');
  await expect.poll(() => dialog()?.textContent).toContain('browser tests');
  expect(dialog()?.textContent).toContain('acme/shop · nightly · ');
  dialog()?.close();
  await expect.poll(() => document.activeElement).toBe(pill);
});
