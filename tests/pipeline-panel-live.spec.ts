import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { actionError } from './action-error-helper';
import { factsOf } from './check-facts';
import { checkLinkName } from './check-link-name-helper';
import { pushChecks, serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import { installFakeStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { showEveryCheck } from './show-every-check';

// The pipeline panel draws the job lists the server sends on the dashboard
// stream, and holds the newest while live updates are paused. Whether the
// server sends one (only when the pull request's CI changed) is the Go tests'
// to prove. The page's EventSource is stubbed so the test decides when a
// snapshot and its list arrive.

declare global {
  interface Window {
    __push: (data: unknown) => void;
    __said: string[];
  }
}

type Counts = {
  passed: number;
  running: number;
  waiting: number;
  failed: number;
};

function pr(ci: string, checks: Counts, forge = 'github') {
  return {
    forge,
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'Add structured logging',
    url: 'https://example.com/42',
    author: 'claude',
    draft: false,
    ci,
    checks,
    labels: [],
    createdAt: new Date(Date.now() - 3600_000).toISOString(),
    updatedAt: new Date(Date.now() - 60_000).toISOString(),
    mergeStatus: 'blocked',
    status: 'blocked',
    kind: 'regular',
    behind: false,
    allowedActions: [] as { action: string }[],
  };
}

function snapshot(item: ReturnType<typeof pr>) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github'), forgeHealth('forgejo')],
    pullRequests: [item],
    issues: [],
  });
}

const RUNNING = pr('pending', { passed: 1, running: 1, waiting: 0, failed: 0 });
const PASSED = pr('success', { passed: 2, running: 0, waiting: 0, failed: 0 });
const RUNNING_FORGEJO = pr(
  'pending',
  { passed: 1, running: 1, waiting: 0, failed: 0 },
  'forgejo',
);
const PASSED_FORGEJO = pr(
  'success',
  { passed: 2, running: 0, waiting: 0, failed: 0 },
  'forgejo',
);

const RUN = [
  {
    name: 'build',
    status: 'completed',
    conclusion: 'success',
    url: 'https://example.com/r/1',
  },
  { name: 'test', status: 'in_progress', url: 'https://example.com/r/2' },
];
const DONE = [
  {
    name: 'build',
    status: 'completed',
    conclusion: 'success',
    url: 'https://example.com/r/1',
  },
  {
    name: 'test',
    status: 'completed',
    conclusion: 'success',
    url: 'https://example.com/r/2',
  },
];

async function stubStream(page: Page) {
  await installFakeStream(page);
  await page.addInitScript(() => {
    window.__push = (data) =>
      (
        window as unknown as { __streamPush: (m: unknown) => void }
      ).__streamPush(data);
  });
}

// Serves the first snapshot and whatever checks `state.checks` holds, and
// sends a failure instead while `state.status` is not 200.
async function open(
  page: Page,
  first: ReturnType<typeof pr>,
  checks: unknown[],
  count = 2,
) {
  await showEveryCheck(page);
  const state = { checks, status: 200 };
  await stubStream(page);
  await serveChecks(page, () => state.checks);
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(first)),
    }),
  );
  await page.goto('/pull-requests.html');
  await page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', PIPELINE)
    .click();
  await expect(page.locator('#pipeline-dialog .pipeline-check')).toHaveCount(
    count,
  );

  return state;
}

async function push(page: Page, item: ReturnType<typeof pr>) {
  await page.evaluate((data) => window.__push(data), snapshot(item));
}

// A snapshot that moves the pull request's CI, with the list the server then
// sends for it, or why it has none.
async function update(
  page: Page,
  state: { checks: unknown[]; status: number },
  item: ReturnType<typeof pr>,
) {
  await push(page, item);
  await pushChecks(
    page,
    {
      kind: 'pull_request',
      forge: item.forge,
      fullName: item.repo,
      number: item.number,
    },
    state.status === 200 ? state.checks : { error: 'forge unreachable' },
  );
}

const dialog = (page: Page) => page.locator('#pipeline-dialog');

test.describe('pipeline panel updates live', () => {
  test('a check going from queued to running shows Show output at once on Forgejo, with no reload', async ({
    page,
  }) => {
    const QUEUED = pr(
      'pending',
      {
        passed: 1,
        running: 0,
        waiting: 1,
        failed: 0,
      },
      'forgejo',
    );
    const before = [
      {
        name: 'build',
        status: 'completed',
        conclusion: 'success',
        url: 'https://example.com/r/1',
      },
      {
        name: 'test',
        status: 'queued',
        url: 'https://example.com/r/2',
        jobId: 2,
      },
    ];
    const state = await open(page, QUEUED, before);
    const view = dialog(page).getByRole('button', {
      name: 'Show output: test',
    });
    await expect(view).toHaveCount(0);
    await expect(
      dialog(page).getByRole('link', {
        name: checkLinkName('Open on Forgejo', 'test'),
      }),
    ).toBeVisible();

    state.checks = [before[0], { ...before[1], status: 'in_progress' }];
    await update(
      page,
      state,
      pr(
        'pending',
        { passed: 1, running: 1, waiting: 0, failed: 0 },
        'forgejo',
      ),
    );

    await expect(view).toBeVisible();
    await expect(
      dialog(page).getByRole('link', {
        name: checkLinkName('Open job on Forgejo', 'test'),
      }),
    ).toHaveCount(1);
  });

  test('a run that fails while its jobs read the same stops the row waiting', async ({
    page,
  }) => {
    const run = { runId: 455, runAttempt: 1 };
    const jobs = [
      {
        name: 'build',
        status: 'completed',
        conclusion: 'failure',
        url: 'https://example.com/r/1',
        ...run,
      },
      {
        name: 'deploy',
        status: 'queued',
        url: 'https://example.com/r/2',
        ...run,
      },
    ];
    const WAITING = pr(
      'failure',
      { passed: 0, running: 0, waiting: 1, failed: 1 },
      'forgejo',
    );
    const state = await open(page, WAITING, jobs);
    const row = page.locator('#pr-rows .row').first();
    await expect(
      row.locator('.ci-label:not(.ci-label-over) .ci-count'),
    ).toHaveText('1/2');

    state.checks = jobs.map((c) => ({
      ...c,
      runFacts: { status: 'completed', conclusion: 'failure' },
    }));
    await update(page, state, WAITING);

    await expect(
      row.locator('.ci-label:not(.ci-label-over) .ci-count'),
    ).toHaveText('');
  });

  test('a pull request dialog with several runs links the running one, and says so', async ({
    page,
  }) => {
    await open(page, RUNNING_FORGEJO, [
      {
        name: 'build',
        status: 'in_progress',
        url: 'https://forge.example/o/r/actions/runs/7/jobs/0',
      },
      {
        name: 'test',
        status: 'completed',
        conclusion: 'success',
        url: 'https://forge.example/o/r/actions/runs/9/jobs/1',
      },
    ]);
    const link = dialog(page).getByRole('link', {
      name: 'Open latest running run on Forgejo (opens in a new tab)',
    });
    await expect(link).toHaveAttribute(
      'href',
      'https://forge.example/o/r/actions/runs/7',
    );
    const box = await link.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('a check finishing changes its pill in place, announced once', async ({
    page,
  }) => {
    const state = await open(page, RUNNING, RUN);
    const items = dialog(page).locator('.pipeline-check');
    const testRow = items.filter({ hasText: 'test' });
    await expect(testRow).toContainText('Running');

    state.checks = DONE;
    await update(page, state, PASSED);

    await expect(testRow).toContainText('Passed');
    await expect(items.filter({ hasText: 'build' })).toHaveCount(1);
    await expect(items).toHaveCount(2);
    await expect(dialog(page).locator('.pipeline-live-status')).toHaveText(
      'Checks updated: test is now Passed.',
    );
  });

  test('a failed live read says so and the next list replaces it', async ({
    page,
  }) => {
    const state = await open(page, RUNNING, RUN);
    state.checks = DONE;
    state.status = 500;
    await update(page, state, PASSED);

    await expect(dialog(page).locator('.pipeline-paused-note')).toHaveText(
      "Couldn't refresh these checks. They may be out of date.",
    );
    await expect(
      dialog(page).locator('.pipeline-check', { hasText: 'test' }),
    ).toContainText('Running');

    state.status = 200;
    await update(page, state, PASSED);

    await expect(
      dialog(page).locator('.pipeline-check', { hasText: 'test' }),
    ).toContainText('Passed');
    await expect(dialog(page).locator('.pipeline-paused-note')).toBeHidden();
  });

  test('two changes that read the same are each announced', async ({
    page,
  }) => {
    const pair = (state: string) => [
      { name: 'a', ...factsOf(state), url: 'https://example.com/r/a' },
      { name: 'b', ...factsOf(state), url: 'https://example.com/r/b' },
    ];
    const state = await open(page, RUNNING, pair('running'));
    // A screen reader speaks a live region when its text changes, so an
    // identical line has to come after the region was emptied.
    await dialog(page).evaluate((node) => {
      const region = node.querySelector('.pipeline-live-status');
      const seen: string[] = [];
      window.__said = seen;
      new MutationObserver(() => seen.push(region?.textContent ?? '')).observe(
        region as Element,
        { childList: true, characterData: true, subtree: true },
      );
    });
    const line = 'Checks updated: 2 checks changed.';
    const spoken = () =>
      page.evaluate(() => window.__said.filter((text) => text !== ''));

    state.checks = pair('success');
    await update(page, state, PASSED);
    await expect.poll(spoken).toEqual([line]);
    state.checks = pair('running');
    await update(page, state, RUNNING);

    await expect.poll(spoken).toEqual([line, line]);
    const all = await page.evaluate(() => window.__said);
    expect(all.slice(all.indexOf(line), all.lastIndexOf(line))).toContain('');
  });

  test('a redraw keeps focus on the same check when an earlier one is gone', async ({
    page,
  }) => {
    const three = [
      { name: 'lint', status: 'in_progress', url: 'https://example.com/r/0' },
      {
        name: 'build',
        status: 'completed',
        conclusion: 'success',
        url: 'https://example.com/r/1',
      },
      { name: 'test', status: 'in_progress', url: 'https://example.com/r/2' },
    ];
    const state = await open(page, RUNNING_FORGEJO, three, 3);
    const link = dialog(page).getByRole('link', {
      name: checkLinkName('Open check page', 'test'),
    });
    await link.focus();

    state.checks = [
      {
        name: 'build',
        status: 'completed',
        conclusion: 'success',
        url: 'https://example.com/r/1',
      },
      {
        name: 'test',
        status: 'completed',
        conclusion: 'success',
        url: 'https://example.com/r/2',
      },
    ];
    await update(page, state, PASSED_FORGEJO);

    await expect(dialog(page).locator('.pipeline-check')).toHaveCount(2);
    await expect(dialog(page).locator('.pipeline-check').nth(1)).toContainText(
      'Passed',
    );
    await expect(
      dialog(page).getByRole('link', {
        name: checkLinkName('Open check page', 'test'),
      }),
    ).toBeFocused();
  });

  test('a redraw moves focus to the close button when its check is gone', async ({
    page,
  }) => {
    const state = await open(page, RUNNING_FORGEJO, RUN);
    await dialog(page)
      .getByRole('link', { name: checkLinkName('Open check page', 'test') })
      .focus();

    state.checks = [
      {
        name: 'build',
        status: 'completed',
        conclusion: 'failure',
        url: 'https://example.com/r/1',
      },
    ];
    await update(
      page,
      state,
      pr(
        'failure',
        { passed: 0, running: 0, waiting: 0, failed: 1 },
        'forgejo',
      ),
    );

    await expect(dialog(page).locator('.pipeline-check')).toHaveCount(1);
    await expect(
      dialog(page).getByRole('button', { name: /close/i }),
    ).toBeFocused();
  });

  test('a rerun that starts redraws the finished panel', async ({ page }) => {
    const state = await open(page, PASSED, DONE);
    state.checks = RUN;
    await update(page, state, RUNNING);
    await expect(
      dialog(page).locator('.pipeline-check', { hasText: 'test' }),
    ).toContainText('Running');
  });

  test('a check that starts to fail moves under Needs attention', async ({
    page,
  }) => {
    const state = await open(page, RUNNING, RUN);
    state.checks = [
      {
        name: 'test',
        status: 'completed',
        conclusion: 'failure',
        url: 'https://example.com/r/2',
      },
      {
        name: 'build',
        status: 'completed',
        conclusion: 'success',
        url: 'https://example.com/r/1',
      },
    ];
    await update(
      page,
      state,
      pr('failure', { passed: 1, running: 0, waiting: 0, failed: 1 }),
    );
    const names = dialog(page).locator('.pipeline-check-name');
    await expect(
      dialog(page).getByRole('group', { name: 'Needs attention (1)' }),
    ).toContainText('test');
    await expect(names).toHaveText(['test', 'build']);
  });

  test('a blocking failure listed first stays first through a live redraw', async ({
    page,
  }) => {
    const req = (name: string, state: string) => ({
      name,
      ...factsOf(state),
      required: true,
      url: `https://example.com/r/${name}`,
    });
    const state = await open(page, RUNNING, [
      req('build', 'running'),
      req('lint', 'failure'),
    ]);
    const names = dialog(page).locator('.pipeline-check-name');
    await expect(names).toHaveText(['lint', 'build']);
    state.checks = [req('build', 'success'), req('lint', 'failure')];
    await update(
      page,
      state,
      pr('failure', { passed: 1, running: 0, waiting: 0, failed: 1 }),
    );
    await expect(dialog(page).locator('.pipeline-check').nth(1)).toContainText(
      'Passed',
    );
    await expect(names).toHaveText(['lint', 'build']);
  });

  test(`has no axe violations after a live update, light and dark at every width`, async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const width of [390, 1280]) {
        await test.step(`${scheme} ${width}px`, async () => {
          await page.setViewportSize({ width, height: 800 });

          await page.emulateMedia({ colorScheme: scheme });

          const state = await open(page, RUNNING, RUN);

          state.checks = DONE;

          await update(page, state, PASSED);

          await expect(
            dialog(page).locator('.pipeline-check').nth(1),
          ).toContainText('Passed');

          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();

          expect(results.violations).toEqual([]);
        });
      }
    }
  });
});

test.describe('pipeline panel with live updates paused', () => {
  test('holds the new list, says so, passes axe, and draws it on resume', async ({
    page,
  }: {
    page: Page;
  }) => {
    await showEveryCheck(page);
    await stubStream(page);
    const state = { status: 200, checks: RUN as unknown[] };
    await serveChecks(page, () => state.checks);
    await page.route('**/api/v1/dashboard', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot(RUNNING)),
      }),
    );
    await page.goto('/pull-requests.html');
    await page.getByRole('switch', { name: 'Live updates' }).click();
    await page
      .locator('#pr-rows .row')
      .first()
      .getByRole('button', PIPELINE)
      .click();
    await expect(dialog(page).locator('.pipeline-check')).toHaveCount(2);
    await expect(dialog(page).locator('.pipeline-paused-note')).toBeHidden();

    state.checks = DONE;
    await update(page, state, PASSED);

    await expect(dialog(page).locator('.pipeline-paused-note')).toHaveText(
      'Live updates are paused. These checks may be out of date.',
    );
    await expect(
      dialog(page).locator('.pipeline-check', { hasText: 'test' }),
    ).toContainText('Running');
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    // Turning updates back on draws the list that waited. The button sits
    // behind the modal panel, so the click is dispatched.
    await page
      .getByRole('switch', { name: 'Live updates' })
      .dispatchEvent('click');
    await expect(dialog(page).locator('.pipeline-check').nth(1)).toContainText(
      'Passed',
    );
    await expect(dialog(page).locator('.pipeline-paused-note')).toBeHidden();
  });
});

// A failed Rerun failed checks puts a Copy button beside the failure. A live
// redraw draws the control again and keeps the keyboard on the same button.
test.describe('pipeline panel rerun control through a live redraw', () => {
  test('a focused Copy button keeps focus', async ({ page }) => {
    const failing = {
      ...pr('failure', { passed: 0, running: 0, waiting: 0, failed: 1 }),
      allowedActions: [{ action: 'rerun_checks' }],
    };
    const state = await open(
      page,
      failing,
      [
        {
          name: 'test',
          status: 'completed',
          conclusion: 'failure',
          runId: 1,
          url: 'https://example.com/r/2',
          required: true,
        },
      ],
      1,
    );
    await page.route('**/api/v1/pull-requests/rerun-checks', (route: Route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify(actionError({ error: 'refused' })),
      }),
    );
    await dialog(page)
      .getByRole('button', { name: 'Rerun failed checks' })
      .click();
    const copy = dialog(page).getByRole('button', {
      name: 'Copy error',
      exact: true,
    });
    await copy.focus();
    await expect(copy).toBeFocused();

    state.checks = [
      {
        name: 'test',
        status: 'completed',
        conclusion: 'failure',
        runId: 1,
        url: 'https://example.com/r/2',
        required: true,
      },
      {
        name: 'extra',
        status: 'completed',
        conclusion: 'failure',
        runId: 1,
        url: 'https://example.com/r/3',
      },
    ];
    await update(page, state, {
      ...failing,
      checks: { passed: 0, running: 0, waiting: 0, failed: 2 },
    });

    await expect(dialog(page).locator('.pipeline-check')).toHaveCount(2);
    await expect(copy).toBeFocused();
  });
});
