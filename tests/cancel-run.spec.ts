import { expect, type Page, type Route } from '@playwright/test';
import { serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { showEveryCheck } from './show-every-check';

// What only the pages can show of "Cancel run" in the pipeline checks dialog:
// the pull request board offers it when the server lists cancel_run for the
// row, and the Main branches page offers it with no such list. The dialog's
// own flow (confirm, refusal, locks, re-reads) is in
// web/src/lib/cancel-run.component.ts (#5931). The page's EventSource is
// stubbed and the checks are served by the test.

function pr(allowed: { action: string }[]) {
  return {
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
    createdAt: new Date(Date.now() - 3600_000).toISOString(),
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
    mergeStatus: 'blocked',
    status: 'blocked',
    kind: 'regular',
    behind: false,
    allowedActions: allowed,
  };
}

type CheckFixture = {
  name: string;
  status: string;
  conclusion?: string;
  url: string;
  jobId?: number;
  runId?: number;
  runName?: string;
  runNumber?: number;
};

const RUNNING: CheckFixture[] = [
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
];

type Cancel = { status: number; body?: unknown };

declare global {
  interface Window {
    __push: (data: unknown) => void;
  }
}

async function open(
  page: Page,
  item: ReturnType<typeof pr>,
  state: {
    checks: unknown[];
    cancel?: Cancel;
    posted: unknown[];
    // Resolve to let a held cancel answer.
    hold?: Promise<void>;
    reads?: number;
    // Set after opening to make the next checks reads fail with it.
    readStatus?: number;
  },
) {
  await showEveryCheck(page);
  // The job list comes down the stream; each ask counts as a read.
  await serveChecks(page, () => {
    state.reads = (state.reads ?? 0) + 1;
    return state.readStatus
      ? { error: 'forge unreachable' }
      : (state.checks as unknown[]);
  });
  await page.addInitScript(() => {
    window.__push = (data) =>
      (
        window as unknown as { __streamPush: (m: unknown) => void }
      ).__streamPush(data);
  });
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [item],
          issues: [],
        }),
      ),
    }),
  );
  await page.route('**/api/v1/checks/cancel-run', async (route: Route) => {
    state.posted.push(route.request().postDataJSON());
    await state.hold;
    const answer = state.cancel ?? { status: 204 };
    return route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: answer.body ? JSON.stringify(answer.body) : '',
    });
  });
  await page.goto('/pull-requests.html');
  await page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', PIPELINE)
    .click();
  const dialog = page.locator('#pipeline-dialog');
  await expect(dialog.locator('.pipeline-check')).toHaveCount(
    state.checks.length,
  );

  return dialog;
}

test.describe('cancel a running pipeline', () => {
  test('offers nothing when the server does not list cancel_run for the row', async ({
    page,
  }) => {
    const dialog = await open(page, pr([]), { checks: RUNNING, posted: [] });

    await expect(
      dialog.getByRole('button', { name: /Cancel run/ }),
    ).toHaveCount(0);
  });

  test('the Main branches dialog offers it too, with no allowed-actions list to ask', async ({
    page,
  }) => {
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
    await page.route('**/api/v1/main-branches', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          generatedAt: new Date().toISOString(),
          counts: {
            failed: 0,
            passed: 0,
            running: 1,
            cancelled: 0,
            awaitingApproval: 0,
            none: 0,
            total: 1,
          },
          forges: [forgeHealth('github')],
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
                committedAt: new Date(Date.now() - 1800_000).toISOString(),
              },
              failingJobs: [],
              finishedAt: null,
              durationSeconds: null,
              runUrl: 'https://example.com/acme/auth-service/actions/runs/1',
              checks: { passed: 0, running: 2, waiting: 0, failed: 0 },
              staleSince: null,
            },
          ],
        }),
      }),
    );
    await serveChecks(page, () => RUNNING.slice(1, 3));
    await page.goto('/');
    await page
      .locator('.ci-slot')
      .getByRole('button', PIPELINE)
      .first()
      .click();
    const dialog = page.getByRole('dialog', { name: /pipeline/i });

    await expect(
      dialog.getByRole('button', { name: 'Cancel run: ci' }),
    ).toBeVisible();
  });
});
