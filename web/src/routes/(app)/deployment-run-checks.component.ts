import * as stream from '../../../../tests/fake-stream-helper';
import capabilities from '../../../../tests/generated/forge-capabilities.json';
import { mainBranchesBody } from '../../../../tests/main-branches-body-helper';
import '../../style.css';
import {
  AxeBuilder,
  expect,
  onHarness,
  type Page,
  type Route,
  test,
} from '../../lib/page/pipeline-run-output-harness';

const installFakeStream = onHarness(stream.installFakeStream);

// Moved from tests/deployment-run-checks.spec.ts (#9344): the page only reads what a stand-in
// server answers, so the harness mounts it without the built app.

const forgeHealth = (forge: keyof typeof capabilities.forges) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

// Opening the run behind a deployment from its status pill (#9065).

const REPO = 'example-org/shop-api';
const SHA = 'd98f3c2000000000000000000000000000000000';
const RUN_URL = `https://example.com/${REPO}/actions/runs/41`;
const deployment = (more: object) => ({
  sha: 'd98f3c2',
  fullSha: SHA,
  at: new Date(Date.now() - 3600_000).toISOString(),
  ...more,
});

const BRANCHES = mainBranchesBody({
  generatedAt: new Date().toISOString(),
  forges: [forgeHealth('github')],
  branches: [
    {
      forge: 'github',
      fullName: REPO,
      url: `https://example.com/${REPO}`,
      branch: 'main',
      status: 'passed',
      commit: {
        sha: 'd98f3c2',
        subject: 'fix: change',
        author: 'sre-dev',
        committedAt: new Date(Date.now() - 1800_000).toISOString(),
      },
      runUrl: RUN_URL,
      checks: {
        passed: 1,
        running: 0,
        waiting: 0,
        failed: 0,
        skipped: 0,
        unknown: 0,
      },
      latestRelease: null,
      failingJobs: [],
      finishedAt: null,
      durationSeconds: null,
      staleSince: null,
      environments: {
        total: 2,
        historyComplete: true,
        items: [
          {
            name: 'production',
            live: deployment({ runId: 41, runUrl: RUN_URL }),
          },
          { name: 'staging', live: deployment({}) },
        ],
      },
    },
  ],
});

const JOBS = {
  run: { id: 41, url: RUN_URL, commit: 'd98f3c2' },
  checks: [
    {
      name: 'deploy',
      status: 'completed',
      conclusion: 'success',
      url: RUN_URL,
    },
  ],
};

async function openTab(page: Page) {
  const asked: string[] = [];
  await installFakeStream(page);
  await page.route('**/api/v1/dashboard/stream/watch', (route: Route) =>
    route.fulfill({ status: 204 }),
  );
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({ json: BRANCHES }),
  );
  await page.route(
    '**/api/v1/checks/deployment-run/checks**',
    (route: Route) => {
      asked.push(new URL(route.request().url()).searchParams.toString());
      return route.fulfill({ json: JOBS });
    },
  );
  history.replaceState(history.state, '', '#deployments');
  await page.goto('/');
  return asked;
}

const row = (page: Page, environment: string) =>
  page.getByRole('listitem').filter({ hasText: environment });
const pill = (page: Page, environment: string) =>
  row(page, environment).getByRole('button', { name: /^Deployed/ });
const panel = (page: Page) =>
  page.getByRole('dialog', { name: 'Pipeline checks' });

for (const [size, viewport] of [
  ['desktop', { width: 1280, height: 800 }],
  ['tablet', { width: 768, height: 1024 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`the pill opens the deployment's run, and gets focus back, ${size} ${colorScheme}`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      const asked = await openTab(page);

      await pill(page, 'production').focus();
      await page.keyboard.press('Enter');
      await expect(panel(page)).toBeVisible();
      await expect(panel(page)).toContainText('deploy');
      await expect(panel(page)).toContainText(`${REPO} · production`);
      expect(asked[0]).toBe(
        'forge=github&fullName=example-org%2Fshop-api&runId=41',
      );
      const found = await new AxeBuilder({ page }).analyze();
      expect(found.violations).toEqual([]);

      await page.keyboard.press('Escape');
      await expect(panel(page)).toBeHidden();
      await expect(pill(page, 'production')).toBeFocused();
    });
  }
}

test('a row with no run has no button and offers the forge', async ({
  page,
}) => {
  await openTab(page);
  await expect(row(page, 'staging')).toBeVisible();
  await expect(pill(page, 'staging')).toHaveCount(0);
  await expect(
    row(page, 'staging').getByRole('link', { name: /^Open on GitHub/ }),
  ).toBeVisible();
});
