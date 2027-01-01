import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { factsOf } from './check-facts';
import { serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { installFakeStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { showEveryCheck } from './show-every-check';

// Running a workflow by hand from the board (#8761). The form's own states are
// component tests (web/src/lib/dialogs/PipelineDialog-run-workflow.component.ts). This
// is what they can't see: a board row opening the dialog with its branch, the
// form's code loading from the built app, and the layout under the real styles.

const WORKFLOWS = 'https://example.com/demo-org/storefront/actions/workflows';

const restore = {
  file: 'restore.yml',
  name: 'Restore backup',
  url: `${WORKFLOWS}/restore.yml`,
  inputs: [
    {
      name: 'date',
      description: 'Day to restore, like 2026-12-24',
      type: 'string',
      required: true,
    },
    {
      name: 'table',
      description: 'Restore only this table. Empty restores everything.',
      type: 'string',
      required: false,
    },
    {
      name: 'dry_run',
      description: 'Only show what would change',
      type: 'boolean',
      required: false,
      default: 'true',
    },
  ],
};
const nightly = {
  file: 'nightly.yml',
  name: 'Nightly backup',
  url: `${WORKFLOWS}/nightly.yml`,
  inputs: [],
};

const board = () => ({
  generatedAt: new Date().toISOString(),
  counts: {
    failed: 0,
    passed: 1,
    running: 0,
    cancelled: 0,
    awaitingApproval: 0,
    none: 0,
    total: 1,
  },
  forges: [forgeHealth('github')],
  branches: [
    {
      forge: 'github',
      fullName: 'demo-org/storefront',
      url: 'https://example.com/demo-org/storefront',
      branch: 'main',
      status: 'passed',
      commit: {
        sha: 'd98f3c2',
        subject: 'fix: change',
        author: 'sre-dev',
        committedAt: new Date(Date.now() - 1800_000).toISOString(),
      },
      failingJobs: [],
      finishedAt: null,
      durationSeconds: null,
      runUrl: 'https://example.com/demo-org/storefront/actions/runs/1',
      checks: {
        passed: 1,
        running: 0,
        waiting: 0,
        failed: 0,
        skipped: 0,
        unknown: 0,
      },
      latestRelease: null,
      staleSince: null,
    },
  ],
});

async function openForm(page: Page) {
  await showEveryCheck(page);
  await installFakeStream(page);
  await page.route('**/api/v1/main-branches', (route) =>
    route.fulfill({ json: board() }),
  );
  await serveChecks(page, () => [
    {
      name: 'build',
      ...factsOf('success'),
      url: 'https://example.com/demo-org/storefront/actions/runs/1/job/1',
    },
  ]);
  await page.route('**/api/v1/workflows?*', (route) =>
    route.fulfill({ json: { workflows: [restore, nightly], canRun: true } }),
  );
  await page.goto('/');
  await page.locator('.ci-slot').getByRole('button', PIPELINE).click();
  const dialog = page.getByRole('dialog', { name: /pipeline/i });
  await dialog.getByRole('button', { name: 'Run a workflow' }).click();
  return page.getByRole('dialog', { name: 'Run a workflow' });
}

async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .include('#pipeline-dialog')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

// How far the dialog's content sticks out to the side.
const overflow = (page: Page) =>
  page
    .locator('#pipeline-dialog .pipeline-dialog-body:not([hidden])')
    .evaluate((body) => body.scrollWidth - body.clientWidth);

for (const width of [1280, 768, 390]) {
  test(`runs a workflow from a board row at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    let posted: unknown = null;
    await page.route('**/api/v1/workflows/run', async (route) => {
      posted = route.request().postDataJSON();
      await route.fulfill({ status: 204 });
    });
    const form = await openForm(page);

    await expect(
      form.getByRole('textbox', { name: 'Branch or tag' }),
    ).toHaveValue('main');
    await form.getByRole('button', { name: 'Run workflow' }).click();
    await expect(form.getByText('Enter a value for date')).toBeVisible();
    await expectAccessible(page);
    expect(await overflow(page)).toBe(0);

    await form.getByRole('textbox', { name: 'date' }).fill('2026-12-24');
    await form.getByRole('button', { name: 'Run workflow' }).click();

    const dialog = page.getByRole('dialog', { name: /pipeline/i });
    await expect(dialog).toContainText(
      'Asked GitHub to run Restore backup on main. It shows here once it starts.',
    );
    expect(posted).toEqual({
      forge: 'github',
      fullName: 'demo-org/storefront',
      workflow: 'restore.yml',
      ref: 'main',
      inputs: { date: '2026-12-24', dry_run: 'true' },
    });
    await expect(
      dialog.getByRole('button', { name: 'Run a workflow' }),
    ).toBeFocused();
    await expectAccessible(page);
  });
}
