import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { factsOf } from './check-facts';
import { pushChecks, serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import { pushStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { branchFields } from './nav-counts-helper';
import { test } from './server-fixture';
import { showEveryCheck } from './show-every-check';

const pr = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'Add structured logging',
  url: 'https://example.com/42',
  author: 'ryankes',
  draft: false,
  ci: 'failure',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
};

const runUrl = 'https://github.com/alrayyes/forge-dashboard/runs/9';

// A browser that has no async clipboard and refuses the selection copy.
async function refuseClipboard(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
    document.execCommand = () => false;
  });
}

async function setup(
  page: Page,
  log: { status: number; body: unknown },
  checks: unknown[] = [
    {
      name: 'build',
      status: 'completed',
      conclusion: 'failure',
      url: runUrl,
      jobId: 9,
      excerpt: 'boom: exit 1',
    },
    {
      name: 'lint',
      status: 'completed',
      conclusion: 'success',
      url: `${runUrl}0`,
    },
  ],
  forge: 'github' | 'forgejo' = 'github',
): Promise<string[]> {
  const asked: string[] = [];
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth(forge)],
          pullRequests: [{ ...pr, forge }],
          issues: [],
        }),
      ),
    }),
  );
  await serveChecks(page, () => checks);
  await page.route('**/api/v1/checks/log*', (route: Route) => {
    asked.push(route.request().url());
    return route.fulfill({
      status: log.status,
      contentType: 'application/json',
      body: JSON.stringify(log.body),
    });
  });
  await page.goto('/pull-requests.html');
  await page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', PIPELINE)
    .click();

  return asked;
}

type ReadCount = { __logReads?: number };

// Counts the log reads whose body the page has fully received, so a test can
// wait for the page to have the answer instead of sleeping.
async function watchLogReads(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as ReadCount & { fetch: typeof fetch };
    w.__logReads = 0;
    const original = w.fetch.bind(window);
    w.fetch = async (...args: Parameters<typeof fetch>) => {
      const res = await original(...args);
      if (String(args[0]).includes('/api/v1/checks/log')) {
        void res
          .clone()
          .text()
          .finally(() => {
            w.__logReads = (w.__logReads ?? 0) + 1;
          });
      }

      return res;
    };
  });
}

async function logWasRead(page: Page): Promise<void> {
  // Polled from here: a page clock faked by the test would stall the page's
  // own timers.
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as ReadCount).__logReads ?? 0),
    )
    .toBeGreaterThan(0);
}

// Holds the next log read until the returned function is called, then answers
// it with `log`. The route replaces the one `setup` made.
async function holdLog(
  page: Page,
  log: { status: number; body: unknown },
): Promise<() => void> {
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/checks/log*', async (route: Route) => {
    await held;
    await route.fulfill({
      status: log.status,
      contentType: 'application/json',
      body: JSON.stringify(log.body),
    });
  });
  await watchLogReads(page);

  return release;
}

test.describe('a check run output in the pipeline dialog', () => {
  test('Show output shows the output with a Copy button, and copies it', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const asked = await setup(page, {
      status: 200,
      body: { text: 'step 1\nboom: exit 1\n', truncated: false },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    const toggle = dialog.getByRole('button', {
      name: 'Show full output: build',
    });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();

    await expect(
      dialog.getByRole('button', { name: 'Hide output: build' }),
    ).toHaveAttribute('aria-expanded', 'true');
    const output = dialog.getByRole('region', { name: 'Output: build' });
    await expect(output).toContainText('boom: exit 1');
    expect(new URL(asked[0]).searchParams.get('jobId')).toBe('9');
    expect(new URL(asked[0]).searchParams.get('forge')).toBe('github');

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    await expect(dialog.locator('.run-output-status')).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'step 1\nboom: exit 1\n',
    );

    // The run on the forge stays one click away.
    await expect(
      dialog.getByRole('link', { name: /Open job on GitHub .*: build/ }),
    ).toHaveAttribute('href', runUrl);

    const results = await new AxeBuilder({ page })
      .include('#pipeline-dialog')
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('opening the output and copying it leave the row controls where they were (#3866)', async ({
    page,
  }) => {
    await setup(page, {
      status: 200,
      body: { text: 'line\n', truncated: false },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const row = dialog.locator('li.pipeline-check', { hasText: 'build' });
    const toggle = row.locator('.run-toggle');
    const jobLink = row.locator('a.run-icon-btn');
    const before = {
      toggle: await toggle.boundingBox(),
      link: await jobLink.boundingBox(),
    };

    await toggle.click();
    await expect(
      row.getByRole('button', { name: 'Copy output: build' }),
    ).toBeVisible();
    expect(await toggle.boundingBox()).toEqual(before.toggle);
    expect(await jobLink.boundingBox()).toEqual(before.link);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(await toggle.boundingBox()).toEqual(before.toggle);
    expect(await jobLink.boundingBox()).toEqual(before.link);
  });

  test('the toggle says Show full output beside an excerpt and keeps its width (#4236)', async ({
    page,
  }) => {
    await setup(
      page,
      { status: 200, body: { text: 'line\n', truncated: false } },
      [
        {
          name: 'build',
          status: 'completed',
          conclusion: 'failure',
          url: runUrl,
          jobId: 9,
          excerpt: 'boom: exit 1',
        },
        {
          name: 'docs',
          status: 'completed',
          conclusion: 'failure',
          url: `${runUrl}1`,
          jobId: 10,
        },
      ],
    );
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const withExcerpt = dialog.getByRole('button', {
      name: 'Show full output: build',
    });
    await expect(withExcerpt).toHaveText('Full output');
    await expect(
      dialog.getByRole('button', { name: 'Show output: docs' }),
    ).toHaveText('Show output');

    const before = await withExcerpt.boundingBox();
    await withExcerpt.click();
    const hide = dialog.getByRole('button', { name: 'Hide output: build' });
    await expect(hide).toHaveText('Hide output');
    expect((await hide.boundingBox())?.width).toBe(before?.width);
  });

  test('at 390px a short-named row keeps its toggle on the line of its name (#4236)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await setup(
      page,
      { status: 200, body: { text: 'line\n', truncated: false } },
      [
        {
          name: 'build',
          status: 'completed',
          conclusion: 'failure',
          url: runUrl,
          jobId: 9,
          excerpt: 'boom: exit 1',
        },
        {
          name: 'docs',
          status: 'completed',
          conclusion: 'failure',
          url: `${runUrl}1`,
          jobId: 10,
        },
      ],
    );
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    for (const [job, label] of [
      ['build', 'Show full output'],
      ['docs', 'Show output'],
    ]) {
      const row = dialog.locator('li.pipeline-check', { hasText: job });
      const toggle = row.getByRole('button', { name: `${label}: ${job}` });
      const name = row.locator('.pipeline-check-name');
      await expect(toggle).toBeVisible();
      const t = await toggle.boundingBox();
      const n = await name.boundingBox();
      // Same line: the toggle's top is not below the name's bottom.
      expect(t?.y).toBeLessThan((n?.y ?? 0) + (n?.height ?? 0));
    }
  });

  test('a JSON dump in the output is one entry that opens to its indented text (#4685)', async ({
    page,
  }) => {
    const dump = [
      '{',
      '  "a": 0,',
      '  "result": "success",',
      '  "needs": [',
      '    1',
      '  ]',
      '}',
    ];
    // The dump is raw lines 299 to 305: a range of three digits each side.
    const before = Array.from({ length: 298 }, (_, i) => `step ${i + 1}`);
    await setup(page, {
      status: 200,
      body: {
        text: [...before, ...dump, 'after', ''].join('\n'),
        truncated: false,
      },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    const output = dialog.getByRole('region', { name: 'Output: build' });
    await expect(output.locator('.run-line')).toHaveCount(300);
    // The number is the raw range, so "line 306" still means line 306.
    const range = output.getByRole('button', { name: 'Copy lines 299-305' });
    await expect(range).toHaveText('299-305');
    await expect(
      output.getByRole('button', { name: 'Copy line 306' }),
    ).toHaveText('306');
    await expect(output.locator('.run-json-compact')).toHaveText(
      '{"a":0,"result":"success","needs":[1]}',
    );
    // The range fits its button, and the collapsed entry is one row tall like
    // a plain line (AC2).
    expect(await range.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    const entryBox = await output.locator('.run-line').nth(298).boundingBox();
    const plainBox = await output.locator('.run-line').nth(0).boundingBox();
    expect(entryBox?.height).toBeGreaterThan(0);
    expect(
      Math.abs((entryBox?.height ?? 0) - (plainBox?.height ?? 1)),
    ).toBeLessThan(2);
    const toggle = output.getByRole('button', { name: 'JSON, lines 299-305' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // The toggle is a 24px target at least (WCAG 2.5.8).
    expect((await toggle.boundingBox())?.height).toBeGreaterThanOrEqual(24);

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(output.locator('.run-json-full')).toHaveText(dump.join('\n'));
    // Indentation survives with Wrap lines off too.
    await dialog.getByLabel('Wrap lines').uncheck();
    await expect(output.locator('.run-json-full')).toHaveCSS(
      'white-space',
      'pre',
    );

    const results = await new AxeBuilder({ page })
      .include('#pipeline-dialog')
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('a JSON dump in a failed check excerpt is one entry too (#4685)', async ({
    page,
  }) => {
    await setup(
      page,
      { status: 200, body: { text: 'x\n', truncated: false } },
      [
        {
          name: 'build',
          status: 'completed',
          conclusion: 'failure',
          url: runUrl,
          jobId: 9,
          excerpt: ['boom', '{', '  "a": 1', '}'].join('\n'),
        },
      ],
    );
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const excerpt = dialog.locator('.run-excerpt');
    await expect(excerpt.locator('.run-line')).toHaveCount(2);
    await expect(excerpt.locator('.run-json-compact')).toHaveText('{"a":1}');
  });

  // The wording, the job link and the colours of each answer are stories
  // (CheckRunOutput.stories.svelte); what stays is the dialog around them. The
  // refused read's axe run covers the error's colours, as every error shares them.
  test('a cut log passes axe in the dialog', async ({ page }) => {
    await setup(page, {
      status: 200,
      body: { text: 'tail\n', truncated: true },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await expect(dialog.locator('.run-output-note')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .include('#pipeline-dialog')
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('a refused read leaves the row with its Copy output and no icon buttons, and passes axe', async ({
    page,
  }) => {
    await setup(page, {
      status: 403,
      body: { error: 'Resource not accessible' },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await expect(dialog.locator('.run-output-error')).toBeVisible();

    const results = await new AxeBuilder({ page })
      .include('#pipeline-dialog')
      .analyze();
    expect(results.violations).toEqual([]);
    await expect(
      dialog.getByRole('button', { name: 'Copy output: build' }),
    ).toHaveText('Copy output');
    await expect(
      dialog.locator('.run-actions button.run-icon-btn:visible'),
    ).toHaveCount(0);
  });

  test('a failed check has a Copy output button beside its excerpt that copies the whole log', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const asked = await setup(page, {
      status: 200,
      body: { text: 'step 1\nboom: exit 1\n', truncated: false },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const copy = dialog.getByRole('button', { name: 'Copy output: build' });

    await copy.focus();
    await page.keyboard.press('Enter');

    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveText(
      'Copied',
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'step 1\nboom: exit 1\n',
    );
    expect(new URL(asked[0]).searchParams.get('jobId')).toBe('9');
    const results = await new AxeBuilder({ page })
      .include('#pipeline-dialog')
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('when the full log cannot be read, Copy output copies the excerpt and says so', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, { status: 404, body: { error: 'gone' } });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();

    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveText(
      /^Copied the excerpt only\. .*no output for this check/,
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'boom: exit 1',
    );
  });

  test('a failed job with no excerpt still has Copy output, and no excerpt box', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(
      page,
      { status: 200, body: { text: 'whole log\n', truncated: false } },
      [
        {
          name: 'build',
          status: 'completed',
          conclusion: 'failure',
          url: runUrl,
          jobId: 9,
        },
      ],
    );
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await expect(dialog.locator('.run-excerpt')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();

    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveText(
      'Copied',
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'whole log\n',
    );
  });

  test('a failed job with no excerpt and an unreadable log copies nothing and says why', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, { status: 404, body: {} }, [
      {
        name: 'build',
        status: 'completed',
        conclusion: 'failure',
        url: runUrl,
        jobId: 9,
      },
    ]);
    await page.evaluate(() => navigator.clipboard.writeText('keep me'));
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();

    await expect(dialog.locator('.pipeline-check-copy-status')).toContainText(
      'Nothing was copied',
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'keep me',
    );
    await expect(
      dialog.getByRole('button', { name: 'Copy output: build' }),
    ).not.toHaveAttribute('aria-disabled');
  });

  test('a failed check with no job and no excerpt has nothing to copy', async ({
    page,
  }) => {
    await setup(page, { status: 200, body: {} }, [
      {
        name: 'build',
        status: 'completed',
        conclusion: 'failure',
        url: runUrl,
      },
    ]);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await expect(dialog.getByRole('listitem')).toHaveCount(1);
    await expect(
      dialog.getByRole('button', { name: 'Copy output: build' }),
    ).toHaveCount(0);
  });

  test('a passed check has no Copy output button', async ({ page }) => {
    await showEveryCheck(page);
    await setup(page, { status: 200, body: { text: '', truncated: false } });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await expect(dialog.getByRole('listitem')).toHaveCount(2);
    await expect(
      dialog.getByRole('button', { name: 'Copy output: lint' }),
    ).toHaveCount(0);
  });

  test('when the clipboard refuses, the status does not claim anything was copied', async ({
    page,
  }) => {
    await refuseClipboard(page);
    await setup(page, {
      status: 200,
      body: { text: 'whole\n', truncated: false },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();

    await expect(dialog.locator('.pipeline-check-copy-status')).toContainText(
      "Couldn't copy automatically",
    );
  });

  test('a log the server cut says so when copied', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, {
      status: 200,
      body: { text: 'tail\n', truncated: true },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();

    await expect(dialog.locator('.pipeline-check-copy-status')).toContainText(
      'Copied the last 256 KB',
    );
  });

  test('a signed-out session says to sign in, and the button keeps focus while loading', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, { status: 401, body: {} });
    const release = await holdLog(page, { status: 401, body: {} });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const copy = dialog.getByRole('button', { name: 'Copy output: build' });

    await copy.focus();
    await page.keyboard.press('Enter');

    const status = dialog.locator('.pipeline-check-copy-status');
    await expect(status).toHaveText('Copying');
    await expect(copy).toHaveAttribute('aria-busy', 'true');
    await expect(copy).toBeFocused();
    release();
    await expect(status).toContainText('Sign in again');
    await expect(copy).toBeFocused();
    await expect(copy).not.toHaveAttribute('aria-busy');
  });

  test('closing the dialog while the log is read leaves no error behind', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, { status: 200, body: { text: 'x', truncated: false } });
    const errors: Error[] = [];
    page.on('pageerror', (e) => errors.push(e));
    const release = await holdLog(page, {
      status: 200,
      body: { text: 'x', truncated: false },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    await page.keyboard.press('Escape');
    release();
    await logWasRead(page);

    expect(errors).toEqual([]);
  });

  test('when every copy route is refused the whole log is selected in a field and the instruction stays', async ({
    page,
  }) => {
    await refuseClipboard(page);
    await setup(page, {
      status: 200,
      body: { text: 'line one\nline two\n', truncated: false },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();

    const field = dialog.getByRole('textbox', {
      name: 'Output to copy: build',
    });
    await expect(field).toHaveValue('line one\nline two\n');
    await expect(field).toBeFocused();
    expect(
      await field.evaluate((el: HTMLTextAreaElement) => [
        el.selectionStart,
        el.selectionEnd,
      ]),
    ).toEqual([0, 18]);
    const status = dialog.locator('.pipeline-check-copy-status');
    await expect(status).toContainText('Cmd+C');
    await expect(status).toContainText('The output is selected below');
  });

  test('pressing Copy output again keeps the field to copy from until the new log arrives', async ({
    page,
  }) => {
    await refuseClipboard(page);
    // The first read fails, so the excerpt is what the field holds, and it is
    // not kept: the second press reads the log again.
    await setup(page, { status: 404, body: {} });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const field = dialog.getByRole('textbox', {
      name: 'Output to copy: build',
    });
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    await expect(field).toHaveValue('boom: exit 1');

    const release = await holdLog(page, {
      status: 200,
      body: { text: 'second log\n', truncated: false },
    });
    await field.focus();
    await dialog
      .getByRole('button', { name: 'Copy output: build' })
      .press('Enter');

    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveText(
      'Copying',
    );
    await expect(field).toHaveValue('boom: exit 1');
    release();
    await expect(field).toHaveValue('second log\n');
  });
});

// The Main branches pipeline dialog for one failed check whose job the test
// can change; `state` is read by the routes, and a poll shows the change.
async function openBranchFailure(
  page: Page,
  log?: (jobId: number) => Promise<void>,
  forge: 'github' | 'forgejo' = 'github',
) {
  const row = (failed: number) => ({
    forge,
    fullName: 'acme/auth-service',
    url: 'https://example.com/acme/auth-service',
    branch: 'main',
    status: 'failed',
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
    checks: { passed: 0, running: 0, waiting: 0, failed },
    staleSince: null,
  });
  const START = '2026-10-03T10:00:00.000Z';
  const state = {
    failed: 1,
    jobId: 9,
    excerpt: 'old boom',
    check: 'failure',
    seconds: 40 as number | undefined,
    attempt: undefined as number | undefined,
    jobAttempt: undefined as number | undefined,
  };
  await page.clock.install();
  const list = () => [
    {
      name: 'build',
      ...factsOf(state.check),
      url: 'https://example.com/r/1',
      startedAt: state.seconds === undefined ? undefined : START,
      completedAt:
        state.seconds === undefined
          ? undefined
          : new Date(Date.parse(START) + state.seconds * 1000).toISOString(),
      runAttempt: state.attempt,
      jobAttempt: state.jobAttempt,
      jobId: state.jobId,
      excerpt: state.excerpt,
    },
  ];
  await serveChecks(page, list);
  const body = () =>
    mainBranchesBody({
      generatedAt: new Date().toISOString(),
      counts: {
        failed: 1,
        passed: 0,
        running: 0,
        cancelled: 0,
        awaitingApproval: 0,
        none: 0,
        total: 1,
      },
      branches: [row(state.failed)],
    });
  // A poll that moves the row also brings the new list, as the server sends it.
  const send = async () => {
    await pushStream(page, { ...branchFields(body()) });
    await pushChecks(
      page,
      { kind: 'main_branch', forge, fullName: 'acme/auth-service' },
      list(),
    );
  };
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body()),
    }),
  );
  await page.route('**/api/v1/checks/log*', async (route: Route) => {
    await log?.(state.jobId);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        text: `log of job ${state.jobId}\n`,
        truncated: false,
      }),
    });
  });
  await page.goto('/');
  await page.locator('.ci-slot').getByRole('button', PIPELINE).first().click();

  return {
    dialog: page.getByRole('dialog', { name: /pipeline/i }),
    state,
    poll: async () => {
      state.failed++;
      await send();
    },
    // The forge kept the job id (a GitHub rerun does) but ran it again.
    rerunSameJob: async () => {
      state.failed = 2;
      state.seconds = 73;
      state.excerpt = 'new boom';
      await send();
    },
    // Forgejo keeps the job id, the page and has no duration: only the
    // attempt number says it ran again.
    retryAttempt: async () => {
      state.failed++;
      state.seconds = undefined;
      state.attempt = 2;
      state.excerpt = 'new boom';
      await send();
    },
    // Forgejo reruns one job: its id, page, run and end time stay, and only
    // the job's own attempt number moves.
    rerunJobAttempt: async () => {
      state.failed++;
      state.jobAttempt = 2;
      await send();
    },
    rerun: async () => {
      state.failed = 2;
      state.jobId = 10;
      state.excerpt = 'new boom';
      await send();
    },
  };
}

test.describe('a rerun gives a failed check a new job', () => {
  test('the field to copy from and its instruction go, so the old log cannot be pasted for the new run', async ({
    page,
  }) => {
    await refuseClipboard(page);
    const { dialog, rerun } = await openBranchFailure(page);
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    const field = dialog.getByRole('textbox', {
      name: 'Output to copy: build',
    });
    await expect(field).toHaveValue('log of job 9\n');

    await rerun();

    await expect(dialog.locator('.run-excerpt .run-line-text')).toHaveText(
      'new boom',
    );
    await expect(field).toHaveCount(0);
    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveText('');
  });

  test('a rerun that keeps the job id clears the field and the line too', async ({
    page,
  }) => {
    await refuseClipboard(page);
    const { dialog, rerunSameJob } = await openBranchFailure(page);
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    const field = dialog.getByRole('textbox', {
      name: 'Output to copy: build',
    });
    await expect(field).toHaveValue('log of job 9\n');

    await rerunSameJob();

    await expect(dialog.locator('.run-excerpt .run-line-text')).toHaveText(
      'new boom',
    );
    await expect(field).toHaveCount(0);
    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveText('');
  });

  test('a retry that changes only the attempt number clears the field too', async ({
    page,
  }) => {
    await refuseClipboard(page);
    const { dialog, state, poll, retryAttempt } = await openBranchFailure(page);
    state.seconds = undefined;
    state.attempt = 1;
    await poll();
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    const field = dialog.getByRole('textbox', {
      name: 'Output to copy: build',
    });
    await expect(field).toHaveValue('log of job 9\n');

    await retryAttempt();

    await expect(dialog.locator('.run-excerpt .run-line-text')).toHaveText(
      'new boom',
    );
    await expect(field).toHaveCount(0);
  });

  test('a Forgejo job rerun that changes only the job attempt reads the new attempt in the output panel (#5606)', async ({
    page,
  }) => {
    const asked: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/checks/log')) asked.push(r.url());
    });
    const { dialog, state, poll, rerunJobAttempt } = await openBranchFailure(
      page,
      undefined,
      'forgejo',
    );
    state.jobAttempt = 1;
    await poll();
    const toggle = dialog.getByRole('button', {
      name: 'Show full output: build',
    });
    await toggle.click();
    await expect(dialog.getByText('log of job 9')).toBeVisible();
    expect(asked.at(-1)).toContain('forge=forgejo');
    expect(asked.at(-1)).toContain('attempt=1');

    await rerunJobAttempt();

    // An open panel keeps what it read; closing and opening it reads the new
    // attempt.
    await dialog.getByRole('button', { name: 'Hide output: build' }).click();
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await expect.poll(() => asked.at(-1)).toContain('attempt=2');
    await expect(dialog.getByText('log of job 9')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .include('#pipeline-dialog')
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('the person keeps their place when the field they are in goes away', async ({
    page,
  }) => {
    await refuseClipboard(page);
    const { dialog, rerun } = await openBranchFailure(page);
    const copy = dialog.getByRole('button', { name: 'Copy output: build' });
    await copy.click();
    const field = dialog.getByRole('textbox', {
      name: 'Output to copy: build',
    });
    await expect(field).toBeFocused();

    await rerun();

    await expect(field).toHaveCount(0);
    await expect(copy).toBeFocused();
  });

  test('a check that stops being a failure takes its field with it', async ({
    page,
  }) => {
    await refuseClipboard(page);
    const { dialog, state, poll } = await openBranchFailure(page);
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    const field = dialog.getByRole('textbox', {
      name: 'Output to copy: build',
    });
    await expect(field).toHaveValue('log of job 9\n');

    state.check = 'running';
    await poll();

    await expect(
      dialog.getByRole('button', { name: 'Copy output: build' }),
    ).toHaveCount(0);
    await expect(field).toHaveCount(0);
  });

  test('a log copied a while ago is read again, since a quick read may have missed lines', async ({
    page,
  }) => {
    await refuseClipboard(page);
    let reads = 0;
    const { dialog } = await openBranchFailure(page, async () => {
      reads++;
    });
    const copy = dialog.getByRole('button', { name: 'Copy output: build' });
    await copy.click();
    await expect(dialog.locator('.pipeline-check-copy-status')).not.toHaveText(
      'Copying',
    );
    await copy.click();
    await expect.poll(() => reads).toBe(1);

    await page.clock.runFor(61_000);
    await copy.click();

    await expect.poll(() => reads).toBe(2);
  });

  test('a forge that gives neither attempt nor duration: a rerun that fails again still clears the field', async ({
    page,
  }) => {
    await refuseClipboard(page);
    const { dialog, state, poll } = await openBranchFailure(page);
    state.seconds = undefined;
    await poll();
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    const field = dialog.getByRole('textbox', {
      name: 'Output to copy: build',
    });
    await expect(field).toHaveValue('log of job 9\n');

    state.excerpt = 'failed again';
    await poll();

    await expect(dialog.locator('.run-excerpt .run-line-text')).toHaveText(
      'failed again',
    );
    await expect(field).toHaveCount(0);
    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveText('');
  });

  test('a later excerpt of the same job keeps the field to copy from', async ({
    page,
  }) => {
    await refuseClipboard(page);
    const { dialog, state, poll } = await openBranchFailure(page);
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    const field = dialog.getByRole('textbox', {
      name: 'Output to copy: build',
    });
    await expect(field).toHaveValue('log of job 9\n');

    state.excerpt = 'a later line of the same job';
    await poll();

    await expect(dialog.locator('.run-excerpt .run-line-text')).toHaveText(
      'a later line of the same job',
    );
    await expect(field).toHaveValue('log of job 9\n');
  });

  test('a log still loading when the check is rerun is not written to the clipboard', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const { dialog, rerun } = await openBranchFailure(page, () => held);
    await watchLogReads(page);
    await page.evaluate(() => navigator.clipboard.writeText('SENTINEL'));

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveText(
      'Copying',
    );
    await rerun();
    await expect(dialog.locator('.run-excerpt .run-line-text')).toHaveText(
      'new boom',
    );
    release();
    await logWasRead(page);

    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'SENTINEL',
    );
  });
});

test.describe('copying by hand on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const width of [390, 1280]) {
    test(`the status line names no keyboard shortcut at ${width}px`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width, height: 844 });
      await refuseClipboard(page);
      await setup(page, {
        status: 200,
        body: { text: 'line one\n', truncated: false },
      });
      const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

      await dialog.getByRole('button', { name: 'Copy output: build' }).tap();

      const status = dialog.locator('.pipeline-check-copy-status');
      await expect(status).toContainText('touch and hold it, then choose Copy');
      await expect(status).not.toContainText(/Ctrl|Cmd/);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations).toEqual([]);
    });
  }
});

test.describe('the copy status line', () => {
  test('a selection that throws leaves no hidden field behind and still offers the field to copy from', async ({
    page,
  }) => {
    await refuseClipboard(page);
    await page.addInitScript(() => {
      const select = HTMLTextAreaElement.prototype.select;
      HTMLTextAreaElement.prototype.select = function () {
        // Only the hidden field the copy makes has no label.
        if (!this.hasAttribute('aria-label')) throw new Error('no selection');
        select.call(this);
      };
    });
    await setup(page, {
      status: 200,
      body: { text: 'old log\n', truncated: false },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();

    await expect(
      dialog.getByRole('textbox', { name: 'Output to copy: build' }),
    ).toHaveValue('old log\n');
    await expect(dialog.locator('textarea:not([aria-label])')).toHaveCount(0);
    await expect(dialog.locator('.pipeline-check-copy-status')).toContainText(
      'Cmd+C',
    );
  });

  test('a dialog closed while the log loads is not copied into', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { tries: number };
      w.tries = 0;
      Object.defineProperty(navigator, 'clipboard', { value: undefined });
      document.execCommand = () => {
        w.tries++;

        return false;
      };
    });
    await setup(page, {
      status: 200,
      body: { text: 'x', truncated: false },
    });
    const release = await holdLog(page, {
      status: 200,
      body: { text: 'x', truncated: false },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    await page.keyboard.press('Escape');
    release();
    await logWasRead(page);

    expect(
      await page.evaluate(() => (window as unknown as { tries: number }).tries),
    ).toBe(0);
  });

  test('a dialog closed while the log loads leaves the clipboard as it was', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, {
      status: 200,
      body: { text: 'x', truncated: false },
    });
    const release = await holdLog(page, {
      status: 200,
      body: { text: 'the log', truncated: false },
    });
    await page.evaluate(() => navigator.clipboard.writeText('SENTINEL'));
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    await page.keyboard.press('Escape');
    release();
    await logWasRead(page);

    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'SENTINEL',
    );
  });

  test('a signed-out read does not put the excerpt on the clipboard', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, { status: 401, body: {} });
    await page.evaluate(() => navigator.clipboard.writeText('SENTINEL'));
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();

    await expect(dialog.locator('.pipeline-check-copy-status')).toContainText(
      'Sign in again',
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'SENTINEL',
    );
  });

  test('a second Copied inside ten seconds is announced again', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, {
      status: 200,
      body: { text: 'a log\n', truncated: false },
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const button = dialog.getByRole('button', { name: 'Copy output: build' });
    const status = dialog.locator('.pipeline-check-copy-status');
    await button.click();
    await expect(status).toHaveText('Copied');
    await status.evaluate((el) => {
      const seen: string[] = [];
      (window as unknown as { seen: string[] }).seen = seen;
      new MutationObserver(() => seen.push(el.textContent ?? '')).observe(el, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });

    await button.click();
    await expect(status).toHaveText('Copied');

    const seen = await page.evaluate(
      () => (window as unknown as { seen: string[] }).seen,
    );
    expect(seen).toEqual(['Copying', 'Copied']);
  });
});

// One Copy button for a failed row (#3257): the excerpt's while the output
// isn't there, the panel's once it is.
test.describe('a failed row has one Copy button', () => {
  const failed = [
    {
      name: 'build',
      status: 'completed',
      conclusion: 'failure',
      url: runUrl,
      jobId: 9,
      excerpt: 'boom: exit 1',
      failedStep: 'Run tests',
    },
  ];
  const log = {
    status: 200,
    body: { text: 'step 1\nboom: exit 1\n', truncated: false },
  };

  test('a closed row shows the step, the excerpt and Copy output', async ({
    page,
  }) => {
    await setup(page, log, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await expect(dialog.getByText('Failed step: Run tests')).toBeVisible();
    await expect(dialog.locator('.run-excerpt')).toBeVisible();
    const copy = dialog.getByRole('button', { name: 'Copy output: build' });
    await expect(copy).toHaveCount(1);
    await expect(copy).toHaveText('Copy output');
    await expect(
      dialog.getByRole('region', { name: 'Output excerpt: build' }),
    ).toBeVisible();
  });

  test('an open, loaded row hides the excerpt and its button and keeps the step', async ({
    page,
  }) => {
    await setup(page, log, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();

    await expect(
      dialog.getByRole('region', { name: 'Output: build' }),
    ).toBeVisible();
    await expect(dialog.locator('.run-excerpt')).toHaveCount(0);
    await expect(dialog.getByText('Failed step: Run tests')).toBeVisible();
    const copy = dialog.getByRole('button', { name: 'Copy output: build' });
    await expect(copy).toHaveCount(1);
    await expect(copy).toHaveAttribute('title', 'Copy output');
    await expect(dialog.getByRole('button', { name: /^Copy log/ })).toHaveCount(
      0,
    );

    const results = await new AxeBuilder({ page })
      .include('#pipeline-dialog')
      .analyze();
    expect(results.violations).toEqual([]);

    // Closing it brings the excerpt back, and focus stays on the toggle.
    await dialog.getByRole('button', { name: 'Hide output: build' }).click();
    await expect(dialog.locator('.run-excerpt')).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Show full output: build' }),
    ).toBeFocused();
    await expect(
      dialog.getByRole('button', { name: 'Copy output: build' }),
    ).toHaveText('Copy output');
  });

  test('while the output loads the excerpt stays and the panel has no Copy; focus moves when the output lands', async ({
    page,
  }) => {
    await setup(page, log, failed);
    const release = await holdLog(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();

    const copy = dialog.getByRole('button', { name: 'Copy output: build' });
    await expect(dialog.locator('.run-excerpt')).toBeVisible();
    await expect(copy).toHaveCount(1);
    await expect(copy).toHaveText('Copy output');

    await copy.focus();
    release();

    await expect(dialog.locator('.run-excerpt')).toHaveCount(0);
    await expect(copy).toHaveAttribute('title', 'Copy output');
    await expect(copy).toBeFocused();
  });

  test('when the output fails to load the excerpt stays and copies itself', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, { status: 404, body: { error: 'gone' } }, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();

    await expect(dialog.locator('.run-output-error')).toBeVisible();
    await expect(dialog.locator('.run-excerpt')).toBeVisible();
    const copy = dialog.getByRole('button', { name: 'Copy output: build' });
    await expect(copy).toHaveCount(1);
    await expect(copy).toHaveText('Copy output');

    await copy.click();
    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveText(
      /^Copied the excerpt only\. /,
    );
  });

  test('a check update redraws the row to match its output state', async ({
    page,
  }) => {
    await setup(page, log, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const subject = {
      kind: 'pull_request' as const,
      forge: 'github',
      fullName: pr.repo,
      number: pr.number,
    };

    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await expect(dialog.locator('.run-excerpt')).toHaveCount(0);
    await pushChecks(page, subject, [{ ...failed[0], excerpt: 'boom again' }]);
    await expect(
      dialog.getByRole('region', { name: 'Output: build' }),
    ).toBeVisible();
    await expect(dialog.locator('.run-excerpt')).toHaveCount(0);
    await expect(
      dialog.getByRole('button', { name: 'Copy output: build' }),
    ).toHaveCount(1);
  });
});

// #3343: the excerpt and its Copy output button leave when the output lands.
// A copy pressed on them while the output loads must not lose its status or
// the keyboard's place: the panel's status line carries it on.
test.describe('a copy pressed while the output loads', () => {
  const failed = [
    {
      name: 'build',
      status: 'completed',
      conclusion: 'failure',
      url: runUrl,
      jobId: 9,
      excerpt: 'boom: exit 1',
    },
  ];
  const log = {
    status: 200,
    body: { text: 'step 1\nboom: exit 1\n', truncated: false },
  };

  const active = (page: Page) =>
    page.evaluate(() => {
      const a = document.activeElement;
      return { tag: a?.tagName ?? '', label: a?.getAttribute('aria-label') };
    });

  test('keeps its Copied status, once, in the panel', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, log, failed);
    const release = await holdLog(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    release();

    await expect(dialog.locator('.run-excerpt')).toHaveCount(0);
    await expect(dialog.locator('.run-output-status')).toHaveText('Copied');
    // Visible once: the excerpt's own status went with its button.
    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveCount(0);
    const a = await active(page);
    expect(a.tag).not.toBe('BODY');
    expect(a.label).toBe('Copy output: build');
  });

  test('keeps the failure message when the copy is refused', async ({
    page,
  }) => {
    await refuseClipboard(page);
    await setup(page, log, failed);
    const release = await holdLog(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    release();

    await expect(dialog.locator('.run-excerpt')).toHaveCount(0);
    await expect(dialog.locator('.run-output-status')).toContainText(
      "Couldn't copy automatically",
    );
    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveCount(0);
    expect((await active(page)).tag).not.toBe('BODY');
  });

  test('changes nothing when no copy was pressed', async ({ page }) => {
    await setup(page, log, failed);
    const release = await holdLog(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    release();

    await expect(dialog.locator('.run-excerpt')).toHaveCount(0);
    await expect(dialog.locator('.run-output-status')).toHaveText('');
    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveCount(0);
  });

  // #3360: the excerpt's refusal has no timer, so it came back on every
  // Show output and was announced again with no new copy.
  test('an old refusal stays quiet when the output is hidden and shown again', async ({
    page,
  }) => {
    await refuseClipboard(page);
    await setup(page, log, failed);
    const release = await holdLog(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    release();
    await expect(dialog.locator('.run-output-status')).toContainText(
      "Couldn't copy automatically",
    );

    await dialog.getByRole('button', { name: 'Hide output: build' }).click();
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await expect(
      dialog.getByRole('button', { name: 'Copy output: build' }),
    ).toBeVisible();
    await expect(dialog.locator('.run-output-status')).toHaveText('');

    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    await expect(dialog.locator('.run-output-status')).toContainText(
      "Couldn't copy automatically",
    );
  });

  // #3424: hiding the panel clears the excerpt's line, not the field the
  // person was told to copy from.
  test('the excerpt field to copy from survives hiding and showing the output', async ({
    page,
  }) => {
    await refuseClipboard(page);
    await setup(page, log, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const field = dialog.getByRole('textbox', {
      name: 'Output to copy: build',
    });
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    await expect(field).toHaveValue(log.body.text);

    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await expect(dialog.locator('.run-output-text')).toBeVisible();
    await dialog.getByRole('button', { name: 'Hide output: build' }).click();
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await expect(dialog.locator('.run-output-text')).toBeVisible();
    await dialog.getByRole('button', { name: 'Hide output: build' }).click();

    await expect(field).toHaveValue(log.body.text);
  });

  test('a copy still running when the output is hidden lands once after Show', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, log, failed);
    await page.evaluate(() => {
      const w = window as unknown as { __let?: () => void; __writes: number };
      w.__writes = 0;
      const gate = new Promise<void>((r) => {
        w.__let = r;
      });
      const real = navigator.clipboard.write.bind(navigator.clipboard);
      navigator.clipboard.write = async (items: ClipboardItem[]) => {
        w.__writes++;
        await gate;
        return real(items);
      };
      const text = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = async (t: string) => {
        w.__writes++;
        await gate;
        return text(t);
      };
    });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await expect(dialog.locator('.run-output-text')).toBeVisible();
    await dialog.getByRole('button', { name: 'Hide output: build' }).click();
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    await expect(dialog.locator('.pipeline-check-copy-status')).toHaveText(
      'Copying',
    );
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await expect(dialog.locator('.run-output-text')).toBeVisible();
    await expect(dialog.locator('.run-output-status')).toHaveText('Copying');

    await page.evaluate(() =>
      (window as unknown as { __let?: () => void }).__let?.(),
    );
    await expect(dialog.locator('.run-output-status')).toHaveText('Copied');
    expect(
      await page.evaluate(
        () => (window as unknown as { __writes: number }).__writes,
      ),
    ).toBe(1);
  });

  test('a copy still running when the output lands shows Copying, then its result', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, log, failed);
    // The excerpt's copy reads the whole log, so it waits on the same read.
    const release = await holdLog(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await page.evaluate(() => {
      // Keep the clipboard write pending until the test lets it go.
      const w = window as unknown as { __let?: () => void };
      const gate = new Promise<void>((r) => {
        w.__let = r;
      });
      const real = navigator.clipboard.write.bind(navigator.clipboard);
      navigator.clipboard.write = async (items: ClipboardItem[]) => {
        await gate;
        return real(items);
      };
      const text = navigator.clipboard.writeText.bind(navigator.clipboard);
      navigator.clipboard.writeText = async (t: string) => {
        await gate;
        return text(t);
      };
    });
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    release();

    await expect(dialog.locator('.run-output-status')).toHaveText('Copying');
    await page.evaluate(() =>
      (window as unknown as { __let?: () => void }).__let?.(),
    );
    await expect(dialog.locator('.run-output-status')).toHaveText('Copied');
  });
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [360, 390, 1280]) {
      test(`output lines carry non-colour cues and the controls fit one row at ${width}px (${scheme})`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
        await setup(page, {
          status: 200,
          body: {
            text: [
              '##[group]Run tests',
              '2026-11-13T10:00:01.123Z ok all fine',
              '2026-11-13T10:00:02.000Z ##[warning]slow test',
              '2026-11-13T10:00:03.000Z ##[error]boom: exit 1',
              '\u001b[31mred\u001b[0m line',
            ].join('\n'),
            truncated: false,
          },
        });
        const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
        const show = dialog.getByRole('button', {
          name: 'Show full output: build',
        });
        await expect(show).toBeVisible();
        await show.click();

        const output = dialog.getByRole('region', { name: 'Output: build' });
        await expect(
          output.locator('.run-line-step .run-line-text'),
        ).toHaveText('Run tests');
        await expect(output.locator('.run-line-warning')).toContainText(
          'Warning',
        );
        await expect(output.locator('.run-line-error').first()).toContainText(
          'Error',
        );
        // Off by default on a phone (#4280), so switch them on to read one.
        await dialog
          .getByRole('checkbox', { name: 'Timestamps' })
          .setChecked(true);
        await expect(output.locator('.run-line-time').first()).toHaveText(
          '10:00:01.123',
        );
        await expect(output).not.toContainText('[31m');
        // Dashed vs solid border: shape, not hue.
        await expect(output.locator('.run-line-warning').first()).toHaveCSS(
          'border-left-style',
          'dashed',
        );
        await expect(output.locator('.run-line-error').first()).toHaveCSS(
          'border-left-style',
          'solid',
        );

        const hide = dialog.getByRole('button', { name: 'Hide output: build' });
        const copy = dialog.getByRole('button', { name: 'Copy output: build' });
        const open = dialog.getByRole('link', {
          name: /^Open job on GitHub \(opens in a new tab\): build$/,
        });
        await expect(hide).toHaveText(/Hide output/);
        const boxes = await Promise.all(
          [hide, copy, open].map((l) => l.boundingBox()),
        );
        for (const b of boxes) {
          expect(b?.height).toBeGreaterThanOrEqual(44);
          expect(b?.x).toBeGreaterThanOrEqual(0);
          expect((b?.x ?? 0) + (b?.width ?? 0)).toBeLessThanOrEqual(width);
        }
        for (const b of [boxes[1], boxes[2]]) {
          expect(b?.width).toBeGreaterThanOrEqual(44);
        }
        const tops = boxes.map((b) => Math.round(b?.y ?? 0));
        expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
        // Open job is an icon: its visible text is gone, so no stray words.
        await expect(open).toHaveText('');

        const results = await new AxeBuilder({ page })
          .include('#pipeline-dialog')
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});

test.describe('a long check output in phone landscape', () => {
  test('stays inside the visible dialog body and hands the scroll on at its edges', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const text = Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join(
      '\n',
    );
    await setup(page, { status: 200, body: { text, truncated: false } });
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();

    const output = dialog.getByRole('region', { name: 'Output: build' });
    await expect(output).toContainText('line 1');
    // The log's lines are the focusable content that makes it scrollable by keyboard.
    await expect(
      output.getByRole('button', { name: 'Copy line 1', exact: true }),
    ).toHaveAttribute('tabindex', '0');

    const body = dialog.locator('.pipeline-dialog-body');
    const outputBox = await output.boundingBox();
    const bodyBox = await body.boundingBox();
    expect(outputBox?.height).toBeLessThanOrEqual(bodyBox?.height ?? 0);
    // It is still a scroll region of its own, not grown to fit the log.
    expect(
      await output.evaluate((el) => el.scrollHeight > el.clientHeight),
    ).toBe(true);
    await expect(output).toHaveCSS('overscroll-behavior-y', 'auto');

    // The footer sits below the body, so a log that starts near the fold is
    // brought into view by scrolling the body, and then ends above the footer.
    await output.evaluate((el) => el.scrollIntoView({ block: 'nearest' }));
    const footerBox = await dialog
      .locator('.pipeline-dialog-footer')
      .boundingBox();
    const box = await output.boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(
      (footerBox?.y ?? 0) + 1,
    );

    // Scrolled to its end, the output passes the wheel on to the body.
    await output.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const before = await body.evaluate((el) => el.scrollTop);
    await page.mouse.move(
      (box?.x ?? 0) + (box?.width ?? 0) / 2,
      (box?.y ?? 0) + (box?.height ?? 0) / 2,
    );
    await page.mouse.wheel(0, 200);
    await expect
      .poll(() => body.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(before);

    const results = await new AxeBuilder({ page })
      .include('#pipeline-dialog')
      .analyze();
    expect(results.violations).toEqual([]);
  });
});

// Numbered lines with a copy button on each (#4280). The number is the button.
test.describe('numbered output lines', () => {
  const log = {
    status: 200,
    body: {
      text: [
        '##[group]Run tests',
        '2026-11-13T10:00:01.123Z ok all fine',
        '2026-11-13T10:00:02.000Z ##[error]boom: exit 1',
        'a'.repeat(300),
        'last line',
      ].join('\n'),
      truncated: false,
    },
  };

  async function open(page: Page) {
    await setup(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    const output = dialog.getByRole('region', { name: 'Output: build' });
    await expect(output).toContainText('last line');

    return { dialog, output };
  }

  test('every line has a visible number, and the buttons name it', async ({
    page,
  }) => {
    const { output } = await open(page);
    const buttons = output.getByRole('button', { name: /^Copy line \d+$/ });
    await expect(buttons).toHaveCount(5);
    for (const n of [1, 2, 3, 4, 5]) {
      const b = output.getByRole('button', { name: `Copy line ${n}` });
      // The accessible name holds the visible number (WCAG 2.5.3).
      await expect(b).toContainText(String(n));
    }
  });

  test('a press copies exactly that line, shows a check beside the number for about two seconds and toasts', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { dialog, output } = await open(page);
    const line3 = output.getByRole('button', { name: 'Copy line 3' });
    await line3.click();

    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'boom: exit 1',
    );
    const toast = dialog
      .getByRole('status')
      .filter({ hasText: 'Line 3 copied' });
    await expect(toast).toBeVisible();
    // The polite live region is the one that says it.
    await expect(toast).toHaveAttribute('aria-live', 'polite');
    const row = output.locator('.run-line').nth(2);
    await expect(row).toHaveClass(/run-line-copied/);
    // The number stays on screen in the copied state.
    await expect(line3).toContainText('3');
    await expect(line3.locator('.run-line-check')).toBeVisible();
    await expect(row).not.toHaveClass(/run-line-copied/, { timeout: 4000 });
    await expect(toast).toBeHidden();
  });

  test('copying a long line puts the whole line on the clipboard', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { output } = await open(page);
    await output.getByRole('button', { name: 'Copy line 4' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'a'.repeat(300),
    );
  });

  test('the line buttons are one tab stop and the arrows move between them', async ({
    page,
  }) => {
    const { output } = await open(page);
    const buttons = output.getByRole('button', { name: /^Copy line \d+$/ });
    const tabbable = await buttons.evaluateAll(
      (els) => els.filter((e) => e.tabIndex === 0).length,
    );
    expect(tabbable).toBe(1);

    await output.getByRole('button', { name: 'Copy line 1' }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(
      output.getByRole('button', { name: 'Copy line 2' }),
    ).toBeFocused();
    await page.keyboard.press('End');
    await expect(
      output.getByRole('button', { name: 'Copy line 5' }),
    ).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(
      output.getByRole('button', { name: 'Copy line 4' }),
    ).toBeFocused();
    await expect(
      output.getByRole('button', { name: 'Copy line 4' }),
    ).toHaveAttribute('tabindex', '0');
    await expect(
      output.getByRole('button', { name: 'Copy line 1' }),
    ).toHaveAttribute('tabindex', '-1');

    // Tab leaves the log: the next stop is not another line button.
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(
        () =>
          document.activeElement
            ?.getAttribute('aria-label')
            ?.startsWith('Copy line') ?? false,
      ),
    ).toBe(false);
  });

  test('Enter and Space on a line button copy it', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { output } = await open(page);
    await output.getByRole('button', { name: 'Copy line 5' }).focus();
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'last line',
    );
    await output.getByRole('button', { name: 'Copy line 2' }).focus();
    await page.keyboard.press('Space');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'ok all fine',
    );
  });

  test('timestamps show on a wide screen and can be switched off', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { dialog, output } = await open(page);
    const toggle = dialog.getByRole('checkbox', { name: 'Timestamps' });
    await expect(toggle).toBeChecked();
    await expect(output.locator('.run-line-time').first()).toBeVisible();
    await toggle.uncheck();
    await expect(output.locator('.run-line-time')).toHaveCount(0);
    // The numbers and the text stay.
    await expect(
      output.getByRole('button', { name: 'Copy line 2' }),
    ).toBeVisible();
    await expect(output).toContainText('ok all fine');
  });

  test('on a phone the timestamps start off and the number gutter is 44px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { dialog, output } = await open(page);
    await expect(
      dialog.getByRole('checkbox', { name: 'Timestamps' }),
    ).not.toBeChecked();
    await expect(output.locator('.run-line-time')).toHaveCount(0);
    const box = await output
      .getByRole('button', { name: 'Copy line 2' })
      .boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeLessThanOrEqual(44.5);
    await dialog.getByRole('checkbox', { name: 'Timestamps' }).check();
    await expect(output.locator('.run-line-time').first()).toBeVisible();
  });

  test('a long unbroken token wraps inside the output instead of touching the edge', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { output } = await open(page);
    const overflow = await output.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('number and timestamp sit on the first text line of a wrapped row', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { dialog, output } = await open(page);
    await dialog.getByRole('checkbox', { name: 'Timestamps' }).check();
    const row = output.locator('.run-line').nth(3);
    // The number's glyph and the text's first line, not the stretched gutter.
    const tops = await row.evaluate((el) => {
      const range = document.createRange();
      const digits = el.querySelector('.run-line-no')?.lastChild as Text;
      range.selectNodeContents(digits);
      const text = el.querySelector('.run-line-text') as HTMLElement;
      const first = document.createRange();
      first.setStart(text.lastChild as Text, 0);
      first.setEnd(text.lastChild as Text, 1);
      return {
        number: range.getBoundingClientRect().top,
        text: first.getBoundingClientRect().top,
        lines: text.getClientRects()[0].height,
      };
    });
    expect(tops.lines).toBeGreaterThan(40);
    expect(Math.abs(tops.number - tops.text)).toBeLessThanOrEqual(3);
  });

  test('a copy that fails says so and leaves no copied state', async ({
    page,
  }) => {
    await refuseClipboard(page);
    const { dialog, output } = await open(page);
    await output.getByRole('button', { name: 'Copy line 2' }).click();
    await expect(
      dialog.getByRole('status').filter({ hasText: /line 2/i }),
    ).toContainText("Couldn't copy line 2");
    await expect(output.locator('.run-line-copied')).toHaveCount(0);
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 1280]) {
      test(`the copied state passes axe at ${width}px (${scheme})`, async ({
        page,
        context,
      }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
        const { dialog, output } = await open(page);
        await dialog.getByRole('checkbox', { name: 'Timestamps' }).check();
        await output.getByRole('button', { name: 'Copy line 3' }).click();
        await expect(output.locator('.run-line-copied')).toHaveCount(1);
        const results = await new AxeBuilder({ page })
          .include('#pipeline-dialog')
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});

// Review round on #4597: a stamp's column fits its text, the hover colour is
// readable, the roving stop survives a shorter reload, rapid copies, empty
// lines, long tokens, forced colours.
test.describe('numbered output lines, second pass', () => {
  const ok = (text: string) => ({
    status: 200,
    body: { text, truncated: false },
  });

  async function openLog(page: Page, log: ReturnType<typeof ok>) {
    await setup(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    const output = dialog.getByRole('region', { name: 'Output: build' });
    await expect(output.locator('.run-line').first()).toBeVisible();

    return { dialog, output };
  }

  // Where the stamp's glyphs end, against where the text cell begins.
  async function stampFit(row: Locator) {
    return row.evaluate((row) => {
      const time = row.querySelector('.run-line-time') as HTMLElement;
      const text = row.querySelector('.run-line-text') as HTMLElement;
      const range = document.createRange();
      range.selectNodeContents(time);

      return {
        overflow: time.scrollWidth - time.clientWidth,
        glyphsRight: range.getBoundingClientRect().right,
        textLeft: text.getBoundingClientRect().left,
      };
    });
  }

  for (const [label, width] of [
    ['the wide dialog', 1280],
    ['a phone with the switch on', 390],
  ] as const) {
    test(`a stamp with a seven-digit fraction stays in its column in ${label}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const { dialog, output } = await openLog(
        page,
        ok(
          '2026-11-13T10:00:56.1234567Z seven digits\n2026-11-13T10:00:01.123Z three',
        ),
      );
      await dialog.getByRole('checkbox', { name: 'Timestamps' }).check();
      for (const n of [0, 1]) {
        const fit = await stampFit(output.locator('.run-line').nth(n));
        expect(fit.overflow).toBeLessThanOrEqual(0);
        // Sub-pixel slack: the text cell also pads its own 8px.
        expect(fit.glyphsRight).toBeLessThanOrEqual(fit.textLeft + 0.5);
      }
    });
  }

  test('a stamped line copies the whole line text whatever the stamp showed', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { output } = await openLog(
      page,
      ok('2026-11-13T10:00:56.1234567Z seven digits'),
    );
    await output.getByRole('button', { name: 'Copy line 1' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'seven digits',
    );
  });

  test('the number keeps 4.5:1 under the pointer in both schemes', async ({
    page,
  }) => {
    const { output } = await openLog(page, ok('one\ntwo'));
    const ratio = async () => {
      await output.getByRole('button', { name: 'Copy line 1' }).hover();
      return output
        .getByRole('button', { name: 'Copy line 1' })
        .evaluate((el) => {
          const rgb = (v: string) =>
            (v.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
          const lum = ([r, g, b]: number[]) => {
            const f = (c: number) => {
              const s = c / 255;
              return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            };
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
          };
          const cs = getComputedStyle(el);
          const a = lum(rgb(cs.color));
          const b = lum(rgb(cs.backgroundColor));
          return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        });
    };
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      expect(await ratio(), scheme).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('a shorter log loaded after focusing a late line still has one tab stop', async ({
    page,
  }) => {
    const log = ok('1\n2\n3\n4\n5\n6');
    await setup(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    const output = dialog.getByRole('region', { name: 'Output: build' });
    await output.getByRole('button', { name: 'Copy line 6' }).focus();
    await dialog.getByRole('button', { name: /^Hide output/ }).click();
    log.body.text = '1\n2';
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await expect(
      output.getByRole('button', { name: 'Copy line 2' }),
    ).toBeVisible();
    const stops = await output
      .getByRole('button', { name: /^Copy line \d+$/ })
      .evaluateAll((els) => els.filter((e) => e.tabIndex === 0).length);
    expect(stops).toBe(1);
  });

  test('copying two lines quickly shows the check on the latest only, until two seconds after it', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { output } = await openLog(page, ok('one\ntwo\nthree'));
    await output.getByRole('button', { name: 'Copy line 2' }).click();
    await page.waitForTimeout(1200);
    await output.getByRole('button', { name: 'Copy line 3' }).click();
    await expect(output.locator('.run-line-copied')).toHaveCount(1);
    await expect(output.locator('.run-line').nth(2)).toHaveClass(
      /run-line-copied/,
    );
    // 2.4s after the first press: the first timer would have cleared it.
    await page.waitForTimeout(1200);
    await expect(output.locator('.run-line').nth(2)).toHaveClass(
      /run-line-copied/,
    );
    await expect(output.locator('.run-line-copied')).toHaveCount(0, {
      timeout: 3000,
    });
  });

  test('an empty line writes nothing to the clipboard and says it is empty, not copied', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { dialog, output } = await openLog(page, ok('one\n\nthree'));
    await page.evaluate(() => navigator.clipboard.writeText('before'));
    await output.getByRole('button', { name: 'Copy line 2' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'before',
    );
    await expect(output.locator('.run-line-copied')).toHaveCount(0);
    await expect(output.locator('.run-line-check')).toHaveCount(0);
    const toast = dialog.getByRole('status').filter({ hasText: 'Line 2' });
    await expect(toast).toHaveText('Line 2 is empty');
    await expect(toast).toHaveAttribute('aria-live', 'polite');
    await expect(dialog.locator('.run-line-toast-on')).toHaveCount(0, {
      timeout: 4000,
    });
  });

  test('a repeat copy whose write hangs never shows an empty toast, and the toast still goes', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { dialog, output } = await openLog(page, ok('one\ntwo'));
    const toast = dialog.locator('.run-line-toast');
    const b = output.getByRole('button', { name: 'Copy line 1' });
    await b.click();
    await expect(toast).toHaveText('Line 1 copied');
    await page.evaluate(() => {
      const w = window as unknown as { __empty: number };
      w.__empty = 0;
      // A permission prompt: the write never settles.
      navigator.clipboard.writeText = () => new Promise(() => {});
      const sample = () => {
        const el = document.querySelector('.run-line-toast');
        if (el?.classList.contains('run-line-toast-on') && !el.textContent)
          w.__empty++;
        requestAnimationFrame(sample);
      };
      sample();
    });
    await b.click();
    await expect(dialog.locator('.run-line-toast-on')).toHaveCount(0, {
      timeout: 4000,
    });
    expect(
      await page.evaluate(
        () => (window as unknown as { __empty: number }).__empty,
      ),
    ).toBe(0);
  });

  test('copying the same line again within two seconds is announced again', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { dialog, output } = await openLog(page, ok('one\ntwo'));
    const toast = dialog.locator('.run-line-toast');
    const b = output.getByRole('button', { name: 'Copy line 1' });
    await b.click();
    await expect(toast).toHaveText('Line 1 copied');
    await toast.evaluate((el) => {
      const w = window as unknown as { __was: (string | null)[] };
      w.__was = [];
      new MutationObserver((records) => {
        for (const r of records) w.__was.push(r.oldValue ?? r.type);
      }).observe(el, {
        characterData: true,
        characterDataOldValue: true,
        childList: true,
        subtree: true,
      });
    });
    await b.click();
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as unknown as { __was: unknown[] }).__was.length,
        ),
      )
      .toBeGreaterThan(0);
    await expect(toast).toHaveText('Line 1 copied');
    const was = await page.evaluate(
      () => (window as unknown as { __was: (string | null)[] }).__was,
    );
    // The text node changed with the same words, so a live region speaks
    // again, and it was never emptied.
    expect(was.length).toBeGreaterThan(0);
    expect(was).not.toContain('');
  });

  for (const [label, width, stamped] of [
    ['320px', 320, false],
    ['the wide dialog', 1280, false],
    ['the wide dialog with timestamps', 1280, true],
    ['320px with timestamps', 320, true],
  ] as const) {
    test(`a 300-character token does not overflow sideways at ${label}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const { dialog, output } = await openLog(
        page,
        ok(`2026-11-13T10:00:01.123Z ${'x'.repeat(300)}\nshort`),
      );
      const sw = dialog.getByRole('checkbox', { name: 'Timestamps' });
      if (stamped) await sw.check();
      else await sw.uncheck();
      const over = await output.evaluate((region) => {
        const row = region.querySelector('.run-line') as HTMLElement;
        const text = row.querySelector('.run-line-text') as HTMLElement;
        return {
          region: region.scrollWidth - region.clientWidth,
          row: row.scrollWidth - row.clientWidth,
          text: text.scrollWidth - text.clientWidth,
        };
      });
      expect(over.region).toBeLessThanOrEqual(0);
      expect(over.row).toBeLessThanOrEqual(0);
      expect(over.text).toBeLessThanOrEqual(0);
    });
  }

  test('forced colours still tell the copied line from the others', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.emulateMedia({ forcedColors: 'active' });
    const { output } = await openLog(page, ok('one\ntwo\nthree'));
    await output.getByRole('button', { name: 'Copy line 2' }).click();
    const copied = output.locator('.run-line-copied');
    await expect(copied).toHaveCount(1);
    const style = (loc: Locator) =>
      loc.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          style: cs.outlineStyle,
          width: parseFloat(cs.outlineWidth),
          color: cs.outlineColor,
        };
      });
    const mine = await style(copied);
    expect(mine.style).not.toBe('none');
    expect(mine.width).toBeGreaterThanOrEqual(2);
    expect(mine.color).not.toBe('rgba(0, 0, 0, 0)');
    const other = await style(output.locator('.run-line').nth(0));
    expect(other.style === 'none' || other.width === 0).toBe(true);
    await expect(copied.locator('.run-line-check')).toBeVisible();
  });
});

test.describe('the Wrap lines switch (#4281)', () => {
  const log = {
    status: 200,
    body: { text: `${'word '.repeat(80)}\nshort`, truncated: false },
  };

  async function open(page: Page) {
    await setup(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    const output = dialog.getByRole('region', { name: 'Output: build' });
    await expect(output.locator('.run-line').first()).toBeVisible();

    return { dialog, output };
  }

  test('lines wrap to start with, and turning it off lets a long line scroll sideways', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { dialog, output } = await open(page);
    const wrap = dialog.getByRole('checkbox', { name: 'Wrap lines' });
    await expect(wrap).toBeChecked();
    const over = () => output.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(await over()).toBeLessThanOrEqual(0);

    await wrap.uncheck();
    await expect.poll(over).toBeGreaterThan(0);
    // Still one scroll area: the line did not grow a scrollbar of its own.
    const text = output.locator('.run-line-text').first();
    expect(
      await text.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);

    await wrap.check();
    await expect.poll(over).toBeLessThanOrEqual(0);
  });
});

test.describe('the wide log dialog (#4281)', () => {
  const lines = Array.from(
    { length: 120 },
    (_, i) =>
      `2026-11-13T10:00:${String(i % 60).padStart(2, '0')}.100Z step ${i + 1} ${'x'.repeat(i === 3 ? 200 : 10)}`,
  );
  const log = {
    status: 200,
    body: { text: lines.join('\n'), truncated: false },
  };

  async function open(page: Page) {
    await setup(page, log);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    const panel = dialog.getByRole('region', { name: 'Output: build' });
    await expect(panel).toContainText('step 120');
    const expand = dialog.getByRole('button', { name: 'Open full log: build' });
    const wide = page.getByRole('dialog', { name: 'Log: build' });

    return { dialog, panel, expand, wide };
  }

  test('Open full log opens a modal with the same log, the switches, Copy log, Close and the run link', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { expand, wide } = await open(page);
    await expect(wide).toBeHidden();
    await expand.click();

    await expect(wide).toBeVisible();
    expect(await wide.evaluate((el) => el.matches(':modal'))).toBe(true);
    await expect(
      wide.getByRole('region', { name: 'Output: build' }),
    ).toContainText('step 120');
    await expect(
      wide.getByRole('region', { name: 'Output: build' }).locator('.run-line'),
    ).toHaveCount(120);
    await expect(
      wide.getByRole('checkbox', { name: 'Timestamps' }),
    ).toBeChecked();
    await expect(
      wide.getByRole('checkbox', { name: 'Wrap lines' }),
    ).toBeChecked();
    await expect(wide.getByRole('button', { name: 'Copy log' })).toBeVisible();
    await expect(
      wide.getByRole('button', { name: 'Close', exact: true }),
    ).toBeVisible();
    await expect(
      wide.getByRole('link', { name: /^Open run on GitHub/ }),
    ).toHaveAttribute('href', runUrl);
    // It is much wider than the 420px panel.
    expect((await wide.boundingBox())?.width).toBeGreaterThan(800);
  });

  test('a click in the dialog gutter, or a drag that ends there, keeps it open; a click on the backdrop closes it', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { expand, wide } = await open(page);
    await expand.click();
    await expect(wide).toBeVisible();
    const box = (await wide.boundingBox())!;
    const midY = box.y + box.height / 2;

    // The 16px margin beside the log is inside the dialog.
    await page.mouse.click(box.x + 8, midY);
    await expect(wide).toBeVisible();

    // A selection drag from the log out into that gutter.
    const line = wide.locator('.run-line').nth(3);
    const lb = (await line.boundingBox())!;
    await page.mouse.move(lb.x + 40, lb.y + lb.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 8, lb.y + lb.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(wide).toBeVisible();

    // A drag released over the backdrop does not close it either.
    await page.mouse.move(lb.x + 40, lb.y + lb.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x - 20, lb.y + lb.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(wide).toBeVisible();

    // A click that starts and ends on the backdrop does.
    await page.mouse.click(box.x - 20, midY);
    await expect(wide).toBeHidden();
  });

  test('Escape, Close and the header X each close it and give focus back to Open full log', async ({
    page,
  }) => {
    const { expand, wide } = await open(page);
    for (const how of ['escape', 'close', 'x'] as const) {
      await expand.click();
      await expect(wide).toBeVisible();
      if (how === 'escape') await page.keyboard.press('Escape');
      else if (how === 'close')
        await wide.getByRole('button', { name: 'Close', exact: true }).click();
      else await wide.getByRole('button', { name: 'Close log dialog' }).click();
      await expect(wide).toBeHidden();
      await expect(expand).toBeFocused();
    }
    // The pipeline dialog itself is still open: Escape closed only the log.
    await expect(
      page.getByRole('dialog', { name: 'Pipeline checks' }),
    ).toBeVisible();
  });

  test('focus starts inside, Tab and Shift+Tab never leave it, and the page behind is inert', async ({
    page,
  }) => {
    const { expand, wide } = await open(page);
    await expand.click();
    await expect(wide).toBeVisible();
    const inside = () =>
      page.evaluate(
        () => !!document.activeElement?.closest('dialog.run-wide-dialog'),
      );
    expect(await inside()).toBe(true);
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await inside()).toBe(true);
    }
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await inside()).toBe(true);
    }
    // Nothing outside the dialog can be reached: the pipeline dialog is inert.
    expect(
      await page.evaluate(() =>
        document.querySelector('#pipeline-dialog')?.matches(':modal'),
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() =>
        document.querySelector('main, body')?.matches(':modal'),
      ),
    ).toBe(false);
    await expect(expand).not.toBeFocused();
  });

  test('the switches changed in the dialog are what the panel shows afterwards', async ({
    page,
  }) => {
    const { dialog, panel, expand, wide } = await open(page);
    await expand.click();
    await wide.getByRole('checkbox', { name: 'Timestamps' }).uncheck();
    await wide.getByRole('checkbox', { name: 'Wrap lines' }).uncheck();
    await page.keyboard.press('Escape');
    await expect(wide).toBeHidden();

    await expect(
      dialog.getByRole('checkbox', { name: 'Timestamps' }),
    ).not.toBeChecked();
    await expect(
      dialog.getByRole('checkbox', { name: 'Wrap lines' }),
    ).not.toBeChecked();
    await expect(panel.locator('.run-line-time')).toHaveCount(0);
    // And the dialog opens with them as they were left.
    await expand.click();
    await expect(
      wide.getByRole('checkbox', { name: 'Timestamps' }),
    ).not.toBeChecked();
  });

  test('closing it leaves the panel 420px wide with its scroll position', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const { dialog, panel, expand, wide } = await open(page);
    await panel.evaluate((el) => {
      el.scrollTop = 200;
    });
    const before = {
      dialog: (await dialog.boundingBox())?.width,
      top: await panel.evaluate((el) => el.scrollTop),
    };
    expect(before.dialog).toBe(420);
    expect(before.top).toBe(200);
    await expand.click();
    await expect(wide).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(wide).toBeHidden();
    expect((await dialog.boundingBox())?.width).toBe(420);
    expect(await panel.evaluate((el) => el.scrollTop)).toBe(before.top);
  });

  test('it has one scroll area, the log, and no horizontal page scroll', async ({
    page,
  }) => {
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 700 });
      const { expand, wide } = await open(page);
      await expand.click();
      await expect(wide).toBeVisible();
      const scrollers = await wide.evaluate((root) =>
        [root, ...root.querySelectorAll<HTMLElement>('*')]
          .filter((el) => {
            const o = getComputedStyle(el).overflowY;
            return (
              (o === 'auto' || o === 'scroll') &&
              el.scrollHeight > el.clientHeight
            );
          })
          .map((el) => el.getAttribute('role') ?? el.tagName),
      );
      expect(scrollers).toEqual(['region']);
      const box = await wide.boundingBox();
      expect(
        (box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= width,
      ).toBe(true);
      await page.keyboard.press('Escape');
      await page.goto('/pull-requests.html');
    }
  });

  test('Copy log copies the whole log and says so inside the dialog', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { expand, wide } = await open(page);
    await expand.click();
    await wide.getByRole('button', { name: 'Copy log' }).click();
    await expect(wide.locator('.run-output-status')).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      lines.join('\n'),
    );
  });

  test('copying a line in the dialog toasts inside the dialog', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const { expand, wide } = await open(page);
    await expand.click();
    await wide
      .getByRole('button', { name: 'Copy line 2', exact: true })
      .click();
    await expect(
      wide.getByRole('status').filter({ hasText: 'Line 2 copied' }),
    ).toBeVisible();
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [320, 390, 1280]) {
      test(`it passes axe at ${width}px (${scheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 800 });
        const { expand, wide } = await open(page);
        await expand.click();
        await expect(wide).toBeVisible();
        const results = await new AxeBuilder({ page })
          .include('dialog.run-wide-dialog')
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }

  test('at 400% text every control stays on screen and the log keeps a usable height', async ({
    page,
  }) => {
    // 1280px at 400% zoom is a 320 x 225 viewport.
    await page.setViewportSize({ width: 320, height: 225 });
    await page.addStyleTag({ content: 'html { font-size: 400% !important; }' });
    const { expand, wide } = await open(page);
    await expand.click();
    await expect(wide).toBeVisible();
    const box = await wide.boundingBox();
    expect(
      (box?.y ?? -1) >= 0 && (box?.y ?? 0) + (box?.height ?? 0) <= 225,
    ).toBe(true);
    const over = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(over).toBeLessThanOrEqual(0);
    // The body of the dialog scrolls rather than clipping its controls.
    for (const name of ['Close log dialog']) {
      await wide.getByRole('button', { name }).scrollIntoViewIfNeeded();
      await expect(wide.getByRole('button', { name })).toBeInViewport();
    }
    await wide
      .getByRole('link', { name: /^Open run on GitHub/ })
      .scrollIntoViewIfNeeded();
    await expect(
      wide.getByRole('link', { name: /^Open run on GitHub/ }),
    ).toBeInViewport();
  });

  test('forced colours keep the dialog edge and its controls visible', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    const { expand, wide } = await open(page);
    await expand.click();
    await expect(wide).toBeVisible();
    const edge = await wide.evaluate((el) => {
      const cs = getComputedStyle(el);
      return parseFloat(cs.borderTopWidth);
    });
    expect(edge).toBeGreaterThanOrEqual(1);
    await expect(wide.getByRole('button', { name: 'Copy log' })).toBeVisible();
  });
});

// #4652: a failed check's excerpt and its full output are one log view.
test.describe('the excerpt and the full output are one log view (#4652)', () => {
  const failed = [
    {
      name: 'build',
      status: 'completed',
      conclusion: 'failure',
      url: runUrl,
      jobId: 9,
      excerpt: 'step 2\n##[error]boom: exit 1',
      failedStep: 'Run tests',
    },
  ];
  const log = {
    status: 200,
    body: { text: 'step 1\nstep 2\n##[error]boom: exit 1\n', truncated: false },
  };

  test('the excerpt has numbered lines, per-line copy, switches and Open full log', async ({
    page,
  }) => {
    await setup(page, log, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const excerpt = dialog.getByRole('region', {
      name: 'Output excerpt: build',
    });

    await expect(excerpt).toContainText('boom: exit 1');
    await expect(
      excerpt.getByRole('button', { name: /^Copy line \d+$/ }),
    ).toHaveCount(2);
    await expect(excerpt.locator('.run-line-tag')).toHaveText('Error');
    await expect(dialog.getByLabel('Wrap lines')).toBeChecked();
    await expect(
      dialog.getByRole('button', { name: 'Open full log: build' }),
    ).toBeVisible();
    await expect(dialog.locator('pre')).toHaveCount(0);
  });

  test('opening the full output swaps the text in place and keeps the switches', async ({
    page,
  }) => {
    await setup(page, log, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog.getByLabel('Wrap lines').uncheck();
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();

    const output = dialog.getByRole('region', { name: 'Output: build' });
    await expect(output).toContainText('step 1');
    await expect(dialog.getByRole('region', { name: /^Output/ })).toHaveCount(
      1,
    );
    await expect(dialog.getByLabel('Wrap lines')).toHaveCount(1);
    await expect(dialog.getByLabel('Wrap lines')).not.toBeChecked();
  });

  test('a log that cannot be read leaves the excerpt, says so, links to the job and keeps one Copy output', async ({
    page,
  }) => {
    await setup(page, { status: 404, body: { error: 'gone' } }, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();

    await expect(
      dialog.getByRole('region', { name: 'Output excerpt: build' }),
    ).toBeVisible();
    const error = dialog.locator('.run-output-error');
    await expect(error).toBeVisible();
    await expect(error).not.toHaveText('');
    await expect(
      error.getByRole('link', { name: /Open job on GitHub/ }),
    ).toHaveAttribute('href', runUrl);
    await expect(
      dialog.getByRole('button', { name: 'Copy output: build' }),
    ).toHaveCount(1);
  });

  test('the Failed step line comes before the excerpt in the page, not only on screen', async ({
    page,
  }) => {
    await setup(page, log, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await expect(dialog.getByText('Failed step: Run tests')).toBeVisible();

    const before = await dialog.evaluate((root) => {
      const step = [...root.querySelectorAll('.pipeline-check-step')][0];
      const excerpt = root.querySelector('.run-excerpt');
      if (!step || !excerpt) return false;

      return !!(
        step.compareDocumentPosition(excerpt) & Node.DOCUMENT_POSITION_FOLLOWING
      );
    });
    expect(before).toBe(true);
  });

  test('focus inside the excerpt moves to the toggle when the full log lands', async ({
    page,
  }) => {
    await setup(page, log, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    const release = await holdLog(page, log);
    await dialog
      .getByRole('button', { name: 'Show full output: build' })
      .click();
    await dialog.getByLabel('Wrap lines').focus();
    release();

    await expect(
      dialog.getByRole('region', { name: 'Output: build' }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Hide output: build' }),
    ).toBeFocused();
  });

  test('Copy log in the dialog, with only the excerpt readable, copies it and says so', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 1280, height: 900 });
    await setup(page, { status: 404, body: { error: 'gone' } }, failed);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
    await dialog.getByRole('button', { name: 'Open full log: build' }).click();
    const wide = page.getByRole('dialog', { name: 'Log: build' });
    await wide.getByRole('button', { name: 'Copy log' }).click();

    await expect(wide.locator('.run-wide-status')).toContainText(
      'Copied the excerpt only',
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'step 2\n##[error]boom: exit 1',
    );
  });

  test('a failed check with an excerpt and no job shows the view without a toggle and copies the excerpt', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await setup(page, log, [
      {
        name: 'build',
        status: 'completed',
        conclusion: 'failure',
        url: runUrl,
        excerpt: 'only an excerpt',
      },
    ]);
    const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });

    await expect(
      dialog.getByRole('region', { name: 'Output excerpt: build' }),
    ).toContainText('only an excerpt');
    await expect(dialog.locator('.run-toggle')).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Copy output: build' }).click();
    await expect(dialog.locator('.pipeline-check-copy-status')).toContainText(
      'Copied the excerpt only',
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'only an excerpt',
    );
  });

  for (const [width, scheme, forced] of [
    [1280, 'light', 'none'],
    [390, 'dark', 'none'],
    [1280, 'light', 'active'],
  ] as const) {
    test(`the excerpt state passes axe at ${width}px, ${scheme}, forced colours ${forced}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: scheme, forcedColors: forced });
      await setup(page, log, failed);
      const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
      await expect(
        dialog.getByRole('region', { name: 'Output excerpt: build' }),
      ).toBeVisible();

      const results = await new AxeBuilder({ page })
        .include('#pipeline-dialog')
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
});
