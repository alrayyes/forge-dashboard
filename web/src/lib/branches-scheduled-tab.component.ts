import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import { dialogAxe } from './dialogs/dialog-axe';
import { resetScheduledReruns } from './scheduled-runs/scheduled-rerun.svelte.js';

// The Branches page's two tabs: the address picks one, the title follows it,
// and the Scheduled runs filters are saved beside the branches' own.

const realFetch = window.fetch;
let scheduledReads = 0;
// What the server says about rerunning the nightly run, and what was posted.
let nightlyRerun: object | null = null;
let posts: unknown[] = [];
// How the server's last nightly run differs from the first one read, and the
// run its job list is of when that one has moved on ahead of the row.
let nightlyRun: object = {};
let listedRun: object | null = null;
let clock = 0;
// The refs the runnable workflows were read from.
let refsRead: (string | null)[] = [];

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
  nightlyRerun = null;
  posts = [];
  nightlyRun = {};
  listedRun = null;
  clock = 0;
  refsRead = [];
  const first = run('nightly', 'failure');
  const nightly = () => ({
    ...first,
    lastRun: { ...first.lastRun, ...nightlyRun },
    rerun: nightlyRerun,
  });
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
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
          run: { ...nightly().lastRun, ...listedRun },
        }),
      );
    if (url.includes('/api/v1/workflows')) {
      refsRead.push(new URL(url, location.href).searchParams.get('ref'));
      const workflow = (name: string) => ({
        file: `${name}.yml`,
        name,
        url: 'https://example.test/wf',
        inputs: [],
      });
      return Promise.resolve(
        Response.json({
          workflows: [workflow('backup'), workflow('nightly')],
          canRun: true,
        }),
      );
    }
    if (url.includes('/api/v1/scheduled-workflows/rerun-checks')) {
      posts.push(JSON.parse(String(init?.body)));
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (!url.includes('/api/v1/scheduled-workflows'))
      return new Promise<Response>(() => {});
    scheduledReads += 1;
    return Promise.resolve(
      Response.json({
        workflows: [run('backup', 'success'), nightly()],
        unread: [],
      }),
    );
  }) as typeof fetch;
  settleBranches([]);
  await page.viewport(1280, 900);
});

afterEach(() => {
  vi.restoreAllMocks();
  resetScheduledReruns();
  axeHelper.reset();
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

function settleBranches(branches: unknown[]) {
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
      branches,
    },
  } as never);
}

const tab = (name: string) => page.getByRole('tab', { name });
const selected = () =>
  document.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
const rows = () =>
  [...document.querySelectorAll('li.mb-row .mb-subject')].map((s) =>
    s.textContent?.trim(),
  );

test('Branches opens first, and Scheduled runs is read for its count', async () => {
  await render(Branches);

  await expect.poll(() => selected()?.trim()).toBe('Branches');
  await expect.poll(() => document.title).toBe('Main branches — Forge Board');
  await expect.poll(() => scheduledReads).toBe(1);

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

const panel = () =>
  document.querySelector<HTMLDialogElement>('#pipeline-dialog[open]');
const axeHelper = dialogAxe(() => panel() as HTMLDialogElement);

async function openNightlyChecks() {
  history.replaceState(history.state, '', '#scheduled');
  await render(Branches);
  await expect.poll(() => rows().length).toBe(2);
  document
    .querySelector<HTMLButtonElement>('li.mb-row .ci-slot button')
    ?.click();
  await expect.poll(() => panel()?.textContent).toContain('browser tests');
}

const panelRole = page.getByRole('dialog');

const panelButton = () =>
  [...(panel()?.querySelectorAll('button') ?? [])].find((b) =>
    /Rerun (failed checks|queued)/.test(b.textContent ?? ''),
  );

test('the run’s checks panel reruns its failed checks', async () => {
  nightlyRerun = { runId: 1, available: true };
  await openNightlyChecks();
  await expect.poll(() => panelButton()?.textContent).toContain('Rerun failed');

  panelButton()?.click();

  await expect.poll(() => panelButton()?.textContent).toContain('Rerun queued');
  expect(panelButton()?.getAttribute('aria-disabled')).toBe('true');
  expect(posts).toEqual([
    { forge: 'foundry', fullName: 'acme/shop', workflow: 'nightly.yml' },
  ]);
  panelButton()?.click();
  expect(posts).toHaveLength(1);
  expect(await axeHelper.clean()).toEqual([]);
  expect(await axeHelper.contrastClean()).toEqual([]);
});

// What the minute poll does: the rows and the open panel's jobs are read again.
function readAgain() {
  vi.restoreAllMocks();
  clock += 61_000;
  const now = Date.now() + clock;
  vi.spyOn(Date, 'now').mockReturnValue(now);
  document.dispatchEvent(new Event('visibilitychange'));
}

const later = () => new Date(Date.now() + 30_000).toISOString();

test('a rerun that fails again can be pressed again', async () => {
  nightlyRerun = { runId: 1, available: true };
  await openNightlyChecks();
  await expect.poll(() => panelButton()?.textContent).toContain('Rerun failed');
  panelButton()?.click();
  await expect.poll(() => panelButton()?.textContent).toContain('Rerun queued');

  nightlyRun = { finishedAt: later() };
  readAgain();

  await expect.poll(() => panelButton()?.textContent).toContain('Rerun failed');
  expect(panelButton()?.getAttribute('aria-disabled')).toBe(null);
});

test('a running run that fails gets the button', async () => {
  nightlyRun = { status: 'running', finishedAt: null };
  await openNightlyChecks();
  expect(panelButton()).toBeUndefined();

  nightlyRun = {};
  nightlyRerun = { runId: 1, available: true };
  readAgain();

  await expect.poll(() => panelButton()?.textContent).toContain('Rerun failed');
});

test('a newer failed run keeps the button', async () => {
  nightlyRerun = { runId: 1, available: true };
  await openNightlyChecks();
  await expect.poll(() => panelButton()?.textContent).toContain('Rerun failed');
  const reads = scheduledReads;

  nightlyRun = {
    id: 2,
    url: 'https://example.test/run/2',
    commit: 'abc1234',
  };
  nightlyRerun = { runId: 2, available: true };
  readAgain();

  await expect.poll(() => scheduledReads).toBeGreaterThan(reads);
  await expect.poll(() => panel()?.textContent).toContain('abc1234');
  await expect.poll(() => panelButton()?.textContent).toContain('Rerun failed');
});

test('a rerun that stops being possible takes the button away', async () => {
  nightlyRerun = { runId: 1, available: true };
  await openNightlyChecks();
  await expect.poll(() => panelButton()?.textContent).toContain('Rerun failed');

  const reason = 'The workflow is turned off.';
  nightlyRerun = {
    runId: 1,
    available: false,
    code: 'workflow_disabled',
    reason,
  };
  readAgain();

  await expect.poll(() => panel()?.textContent).toContain(reason);
  expect(panelButton()).toBeUndefined();
});

test('no button while the jobs listed are of another run than the row’s', async () => {
  nightlyRerun = { runId: 1, available: true };
  listedRun = { id: 2 };
  await openNightlyChecks();
  expect(panelButton()).toBeUndefined();

  nightlyRun = { id: 2 };
  nightlyRerun = { runId: 2, available: true };
  readAgain();

  await expect.poll(() => panelButton()?.textContent).toContain('Rerun failed');
});

test('a run that can’t be rerun says why in the panel', async () => {
  const reason = 'The workflow is turned off.';
  nightlyRerun = {
    runId: 1,
    available: false,
    code: 'workflow_disabled',
    reason,
  };
  await openNightlyChecks();

  await expect.poll(() => panel()?.textContent).toContain(reason);
  expect(panelButton()).toBeUndefined();
});

test('the run’s checks panel runs this workflow on the default branch', async () => {
  settleBranches([
    {
      forge: 'foundry',
      fullName: 'acme/shop',
      url: 'https://example.test/acme/shop',
      branch: 'trunk',
      status: 'passed',
      commit: {
        sha: 'd98f3c2',
        subject: 'fix: change',
        author: 'sre-dev',
        committedAt: new Date().toISOString(),
      },
      failingJobs: [],
      finishedAt: new Date().toISOString(),
      durationSeconds: 252,
      runUrl: 'https://example.test/run/1',
      checks: {},
      latestRelease: null,
      staleSince: null,
    },
  ]);
  await openNightlyChecks();

  await panelRole.getByRole('button', { name: 'Run a workflow' }).click();

  await expect
    .element(page.getByRole('textbox', { name: 'Branch or tag' }))
    .toHaveValue('trunk');
  await expect
    .element(page.getByRole('combobox', { name: 'Workflow' }))
    .toHaveValue('nightly.yml');
  expect(refsRead).toEqual(['trunk']);
});
