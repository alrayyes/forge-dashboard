import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { installFakeStream, pushStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// While the server says a finished check has outdated what a row's CI pill was
// read from (`rechecking`), the pill keeps its word and count, draws a
// quiet cue (a dashed track and a refresh mark) and says it in its name. False
// or absent leaves the row as it was, and the cue says nothing about which way
// the checks went. The cue is still: nothing moves, so there is no motion to
// reduce.
// https://github.com/alrayyes/forge-dashboard/issues/5772
// Main branch rows take the same cue:
// https://github.com/alrayyes/forge-dashboard/issues/6452

function pr(number: number, title: string, extra: Record<string, unknown>) {
  return {
    forge: 'forgejo',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://git.example/alrayyes/app/pulls/${number}`,
    author: 'claude',
    draft: false,
    ci: 'failure',
    checks: { passed: 3, running: 0, waiting: 0, failed: 1 },
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (200 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
    ...extra,
  };
}

const snapshot = (pullRequests: unknown[]) =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('forgejo')],
    pullRequests,
    issues: [],
    openIssueCount: 0,
    repos: [],
    hiddenDrafts: 0,
  });

const ROWS = () => [
  pr(1, 'Held on a delivery', { rechecking: true }),
  pr(2, 'Said false', { rechecking: false }),
  pr(3, 'Said nothing', {}),
];

async function openBoard(page: Page, rows = ROWS()) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({ json: snapshot(rows) }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row').first()).toBeVisible();
}

const row = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: title });
const pill = (page: Page, title: string) =>
  row(page, title).locator('.ci-pill');

for (const [name, size] of [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 800 }],
] as const) {
  test.describe(`a rechecking pull request on a ${name}`, () => {
    test.use({ viewport: size });

    test('the cue shows, the word stays, the name says it', async ({
      page,
    }) => {
      await openBoard(page);

      const held = pill(page, 'Held on a delivery');
      await expect(held).toHaveClass(/rechecking/);
      await expect(held.locator('.ci-recheck')).toBeVisible();
      await expect(held.locator('.ci-recheck')).toHaveText('\u21bb');
      // The mark sits on the track's top right corner, not above the button.
      const [mark, track] = await Promise.all([
        held.locator('.ci-recheck').boundingBox(),
        held.locator('.ci-track').boundingBox(),
      ]);
      expect(Math.abs(mark!.y - (track!.y - 3))).toBeLessThanOrEqual(1);
      expect(
        Math.abs(mark!.x + mark!.width - (track!.x + track!.width)),
      ).toBeLessThanOrEqual(1);
      await expect(held.locator('.ci-track')).toHaveCSS(
        'border-top-style',
        'dashed',
      );
      await expect(
        held.locator('.ci-label:not(.ci-label-over) .ci-word'),
      ).toHaveText('Failed');
      await expect(held).toHaveAccessibleName(/^Failed .*being read again\.$/);
      await expect(held).toHaveClass(/failure/);
    });

    test('false and absent look as they do today', async ({ page }) => {
      await openBoard(page);

      for (const title of ['Said false', 'Said nothing']) {
        await expect(pill(page, title)).not.toHaveClass(/rechecking/);
        await expect(pill(page, title).locator('.ci-recheck')).toHaveCount(0);
        await expect(pill(page, title).locator('.ci-track')).not.toHaveCSS(
          'border-top-style',
          'dashed',
        );
        await expect(pill(page, title)).not.toHaveAccessibleName(/read again/);
      }
    });

    test('the cue does not make a row taller', async ({ page }) => {
      await openBoard(page);

      const height = async (title: string) =>
        (await row(page, title).boundingBox())?.height ?? 0;
      const plain = await height('Said nothing');

      expect(plain).toBeGreaterThan(0);
      expect(await height('Held on a delivery')).toBeLessThanOrEqual(plain + 1);
    });

    test('the cue goes without a reload when the flag clears', async ({
      page,
    }) => {
      let push: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        push = resolve;
      });
      let served = false;
      await page.route('**/api/v1/dashboard/stream*', async (route: Route) => {
        if (served) return route.fulfill({ status: 404, json: {} });
        await gate;
        served = true;
        return route.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          body: `data: ${JSON.stringify(
            snapshot([
              pr(1, 'Held on a delivery', {
                updatedAt: new Date().toISOString(),
              }),
            ]),
          )}\n\n`,
        });
      });
      await page.route(/\/api\/v1\/dashboard(\?.*)?$/, (route: Route) =>
        route.fulfill({
          json: snapshot([pr(1, 'Held on a delivery', { rechecking: true })]),
        }),
      );
      await page.goto('/pull-requests.html');
      await expect(pill(page, 'Held on a delivery')).toHaveClass(/rechecking/);

      push();

      await expect(pill(page, 'Held on a delivery')).not.toHaveClass(
        /rechecking/,
      );
      await expect(
        pill(page, 'Held on a delivery').locator('.ci-recheck'),
      ).toHaveCount(0);
      await expect(pill(page, 'Held on a delivery')).not.toHaveAccessibleName(
        /read again/,
      );
    });

    test('has no axe violations', async ({ page }) => {
      await openBoard(page);

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .include('#pr-rows')
        .analyze();

      expect(results.violations).toEqual([]);
    });
  });
}

function branch(name: string, extra: Record<string, unknown> = {}) {
  return {
    forge: 'forgejo',
    fullName: `alrayyes/${name}`,
    url: `https://git.example/alrayyes/${name}`,
    branch: 'main',
    status: 'failed',
    commit: {
      sha: 'd98f3c2',
      subject: 'fix: a thing',
      author: 'claude',
      committedAt: new Date(Date.now() - 1800_000).toISOString(),
    },
    failingJobs: ['test'],
    finishedAt: null,
    durationSeconds: null,
    runUrl: `https://git.example/alrayyes/${name}/actions/runs/1`,
    checks: {
      passed: 3,
      running: 0,
      waiting: 0,
      failed: 1,
      skipped: 0,
      unknown: 0,
    },
    latestRelease: null,
    staleSince: null,
    ...extra,
  };
}

const branchPage = (branches: unknown[]) => ({
  generatedAt: new Date().toISOString(),
  forges: [forgeHealth('forgejo')],
  branches,
});

async function openBranches(page: Page) {
  await installFakeStream(page);
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      json: branchPage([
        branch('held', { rechecking: true }),
        branch('said-false', { rechecking: false }),
        branch('plain'),
      ]),
    }),
  );
  await page.goto('/');
  await expect(page.getByTestId('main-branch-row')).toHaveCount(3);
}

const branchRow = (page: Page, name: string) =>
  page.getByTestId('main-branch-row').filter({ hasText: `alrayyes/${name}` });

for (const [name, size] of [
  ['phone', { width: 390, height: 800 }],
  ['tablet', { width: 768, height: 1024 }],
  ['desktop', { width: 1280, height: 800 }],
] as const) {
  test.describe(`a rechecking main branch on a ${name}`, () => {
    test.use({ viewport: size });

    test('the row takes the cue until a stream message drops the flag', async ({
      page,
    }) => {
      await openBranches(page);
      const held = branchRow(page, 'held').locator('.ci-pill');

      await expect(held).toHaveClass(/rechecking/);
      await expect(held.locator('.ci-recheck')).toBeVisible();
      await expect(held.locator('.ci-track')).toHaveCSS(
        'border-top-style',
        'dashed',
      );
      await expect(held).toHaveAccessibleName(/^Failed .*being read again\.$/);
      for (const other of ['said-false', 'plain']) {
        const pill = branchRow(page, other).locator('.ci-pill');
        await expect(pill).not.toHaveClass(/rechecking/);
        await expect(pill).not.toHaveAccessibleName(/read again/);
      }
      const height = async (repo: string) =>
        (await branchRow(page, repo).boundingBox())?.height ?? 0;
      expect(await height('held')).toBeLessThanOrEqual(
        (await height('plain')) + 1,
      );
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .include('.mb-list')
        .analyze();
      expect(results.violations).toEqual([]);

      const next = branchPage([
        branch('held'),
        branch('said-false'),
        branch('plain'),
      ]);
      // Both names the stream sends the rows under.
      await pushStream(page, { mainBranchPage: next, mainBranches: next });

      await expect(held).not.toHaveClass(/rechecking/);
      await expect(held.locator('.ci-recheck')).toHaveCount(0);
      await expect(held).not.toHaveAccessibleName(/read again/);
    });
  });
}
