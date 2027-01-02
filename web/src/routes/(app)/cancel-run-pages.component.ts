import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Dashboard from '#lib/page/Dashboard.svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { mockFeed } from '../../../.storybook/mock-feed';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '../../lib/data/forges';
import { teachShippedForges } from '../../lib/data/forges-fixture';
import type { Check } from '../../lib/data/pipeline-checks';
import Branches from './+page.svelte';
import NeedsYou from './needs-you/+page.svelte';

// What only the pages can show of "Cancel run" in the pipeline checks dialog:
// the pull request board offers it when the server lists cancel_run for the
// row, and the Main branches page offers it with no such list. The dialog's
// own flow (confirm, refusal, locks, re-reads) is in cancel-run.component.ts.
// Moved from tests/cancel-run.spec.ts (#5931). The real pages are mounted over
// a stand-in feed of jobs, with the app's styles.

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;
let restore: () => void = () => {};
// How many live streams the page under test has opened.
let streams = 0;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const RUNNING: Check[] = [
  {
    name: 'build',
    status: 'completed',
    conclusion: 'success',
    url: 'https://example.com/r/1',
    jobId: 1,
    runId: 77,
    runName: 'ci',
  },
  {
    name: 'lint',
    status: 'in_progress',
    url: 'https://example.com/r/2',
    jobId: 2,
    runId: 77,
    runName: 'ci',
  },
  {
    name: 'test',
    status: 'queued',
    url: 'https://example.com/r/3',
    jobId: 3,
    runId: 77,
    runName: 'ci',
  },
  {
    name: 'external-ci',
    status: 'in_progress',
    url: 'https://example.com/r/4',
  },
] as Check[];

function clearState() {
  sessionStorage.clear();
  localStorage.clear();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

beforeEach(() => {
  streams = 0;
  clearState();
  // The dialog lists every check, the passed ones too.
  sessionStorage.setItem('forge-dashboard:show-skipped-checks', '1');
  teachShippedForges();
  // The live stream never connects: the pages draw what they were answered.
  vi.stubGlobal(
    'EventSource',
    class {
      constructor() {
        streams++;
      }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
});

afterEach(() => {
  restore();
  restore = () => {};
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetDashboardRead();
  resetForgeCapabilities();
  clearState();
});

const now = new Date().toISOString();
const forge = {
  forge: 'github',
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges.github },
};

const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const cancelButtons = (name: RegExp) =>
  [...dialog().querySelectorAll('button')].filter((b) =>
    name.test(b.textContent?.trim() ?? ''),
  );

async function boardDialog(allowedActions: { action: string }[]) {
  window.fetch = ((input: RequestInfo | URL) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard')
      return Promise.resolve(
        json({
          generatedAt: now,
          forges: [forge],
          repos: [],
          pullRequests: [
            {
              forge: 'github',
              repo: 'alrayyes/forge-dashboard',
              number: 42,
              title: 'Add structured logging',
              url: 'https://example.com/42',
              author: 'claude',
              draft: false,
              ci: 'pending',
              checks: { passed: 1, running: 2, waiting: 0, failed: 0 },
              labels: [],
              createdAt: now,
              updatedAt: now,
              mergeStatus: 'blocked',
              status: 'blocked',
              kind: 'regular',
              behind: false,
              allowedActions,
            },
          ],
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
  await render(Dashboard, { view: 'pulls' });
  await expect
    .poll(() => document.querySelectorAll('#pr-rows > .row').length)
    .toBe(1);
  restore = mockFeed(() => ({ checks: RUNNING }));
  await page
    .elementLocator(document.querySelector('#pr-rows .row') as HTMLElement)
    .getByRole('button', { name: /^(Running|Queued|Pending)\b/i })
    .first()
    .click();
  await expect
    .poll(() => {
      // The passed group starts closed.
      dialog()
        .querySelector<HTMLElement>(
          '.pipeline-group-toggle[aria-expanded="false"]',
        )
        ?.click();
      return dialog().querySelectorAll('.pipeline-check').length;
    })
    .toBe(RUNNING.length);
}

test('the board offers Cancel run when the server lists cancel_run for the row', async () => {
  await boardDialog([{ action: 'cancel_run' }]);

  await expect
    .element(page.getByRole('button', { name: 'Cancel run…' }))
    .toBeVisible();
});

test('the board offers nothing when the server does not list cancel_run for the row', async () => {
  await boardDialog([]);

  expect(cancelButtons(/Cancel run/)).toEqual([]);
  await expect.element(page.getByRole('dialog')).toBeVisible();
});

test('the Main branches dialog offers it too, with no allowed-actions list to ask', async () => {
  settleDashboardRead({
    generatedAt: now,
    forges: [forge],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: now,
      forges: [forge],
      counts: {
        failed: 0,
        passed: 0,
        running: 1,
        cancelled: 0,
        awaitingApproval: 0,
        none: 0,
        total: 1,
      },
      branches: [
        {
          forge: 'github',
          fullName: 'acme/auth-service',
          url: 'https://example.com/acme/auth-service',
          branch: 'main',
          status: 'running',
          commit: {
            sha: 'd98f3c2',
            subject: 'fix: change',
            author: 'sre-dev',
            committedAt: now,
          },
          failingJobs: [],
          finishedAt: null,
          durationSeconds: null,
          runUrl: 'https://example.com/acme/auth-service/actions/runs/1',
          checks: { passed: 0, running: 2, waiting: 0, failed: 0 },
          staleSince: null,
        },
      ],
    },
  } as never);
  window.fetch = (() =>
    Promise.resolve(
      json({ error: 'not stubbed' }, 404),
    )) as unknown as typeof fetch;
  await page.viewport(1280, 900);
  await render(Branches);
  await expect
    .poll(
      () => document.querySelectorAll('[data-testid="main-branch-row"]').length,
    )
    .toBe(1);
  // The page attaches its own stream to the feed; the stand-in goes on top.
  await expect.poll(() => streams).toBeGreaterThan(0);
  restore = mockFeed(() => ({ checks: RUNNING.slice(1, 3) }));
  await page
    .elementLocator(
      document.querySelector('[data-testid="main-branch-row"]') as HTMLElement,
    )
    .getByRole('button', { name: /^(Running|Queued|Pending)\b/i })
    .first()
    .click();

  await expect
    .element(page.getByRole('button', { name: 'Cancel run…' }))
    .toBeVisible();
});

test('a default branch line on Needs you offers Cancel run from its pill', async () => {
  window.fetch = ((input: RequestInfo | URL) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/main-branches')
      return Promise.resolve(
        json({
          generatedAt: now,
          forges: [forge],
          branches: [
            {
              forge: 'github',
              fullName: 'acme/target',
              url: 'https://example.com/acme/target',
              branch: 'main',
              status: 'running',
              checks: { passed: 1, running: 2, waiting: 0, failed: 0 },
              commit: {
                sha: 'd98f3c2',
                subject: 'fix: a change',
                author: 'somebody',
                committedAt: now,
              },
              failingJobs: [],
              finishedAt: null,
              durationSeconds: null,
              runUrl: '',
              staleSince: null,
              scheduledFailures: [
                {
                  workflow: 'nightly.yml',
                  name: 'Nightly tests',
                  url: 'https://example.com/r/9',
                  commit: 'd98f3c2',
                  finishedAt: now,
                  hideId: 'nightly-1',
                },
              ],
            },
          ],
        }),
      );
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 900);
  await render(NeedsYou);
  restore = mockFeed(() => ({ checks: RUNNING }));
  await page
    .getByRole('button', { name: /^Running/ })
    .first()
    .click();

  await expect
    .element(page.getByRole('button', { name: 'Cancel run…' }))
    .toBeVisible();
});
