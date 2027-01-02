import { fullIssue } from '../../../../tests/full-rows-helper';
import { mainBranchesBody } from '../../../../tests/main-branches-body-helper';
import { quickPill as quickPillOf } from '../../../../tests/quick-pills-helper';
import { beforeOpening, board } from './moved-spec-server';
import {
  AxeBuilder,
  expect,
  type Locator,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/empty-filter-message.spec.ts (#5931): the real Main
// branches, Pull requests and Issues pages are mounted over a stand-in server.

// #6126: a status pick stays when its last row leaves, and the empty list says
// which pick did it and offers to undo only that one. Nothing here switches the
// pick, moves focus, or speaks more than once. The wording and the filters each
// reset are unit tests (empty-results.test.ts, main-branches-no-match.test.ts)
// and the button and region are a component test; what needs the whole page is
// the refresh that empties the list, where focus sits after it, and the reset
// leaving the other filters alone.

// Typed for Playwright's Locator, and it returns this harness's.
const quickPill = onHarness(quickPillOf) as unknown as (
  ...args: [page: Page, name: string, group?: 'ci']
) => Locator;

test.beforeEach(({ page }) => beforeOpening(page));

const fresh = () => new Date().toISOString();

function branch(name: string, status: 'passed' | 'failed') {
  return {
    forge: 'github',
    fullName: name,
    url: `https://example.com/${name}`,
    branch: 'main',
    status,
    commit: {
      sha: 'd98f3c2',
      subject: 'fix: a change',
      author: 'dev',
      committedAt: fresh(),
    },
    failingJobs: status === 'failed' ? ['build'] : [],
    queuedOnly: false,
    checks: {
      passed: 0,
      skipped: 0,
      running: 0,
      waiting: 0,
      failed: 0,
      unknown: 0,
    },
    latestRelease: null,
    finishedAt: fresh(),
    durationSeconds: 60,
    runUrl: `https://example.com/${name}/actions/runs/1`,
    staleSince: null,
  };
}

function pull(number: number, ci: 'success' | 'failure' | 'pending') {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'ryankes',
    draft: false,
    ci,
    labels: [],
    createdAt: fresh(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
  };
}

type Mock = { branches: unknown[]; pulls: unknown[]; issues?: unknown[] };

async function serve(page: Page, mock: Mock) {
  await page.route('**/api/v1/forge-notifications', (route: Route) =>
    route.fulfill({ json: { forgejo: 'off', notifications: [] } }),
  );
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  const dashboard = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        board({
          pullRequests: mock.pulls as object[],
          issues: (
            (mock.issues ?? []) as Parameters<typeof fullIssue>[0][]
          ).map(fullIssue),
          openIssueCount: mock.issues?.length ?? 0,
        }),
      ),
    });
  await page.route('**/api/v1/dashboard*', dashboard);
  await page.route('**/api/v1/dashboard/refresh*', dashboard);
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        mainBranchesBody({
          generatedAt: fresh(),
          counts: {},
          branches: mock.branches,
        }),
      ),
    }),
  );
}

// Wide, the pill is in the bar; on a phone it is in the Filters sheet.
async function pickFailing(page: Page, width: number) {
  if (width > 760) return quickPill(page, 'Failing').click();
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page
    .getByRole('dialog', { name: 'Filters' })
    .getByRole('radio', { name: /^Failing/ })
    .click();
  await page.getByRole('button', { name: /^Show \d+ result/ }).click();
}

// Main branches: the pills are in the bar wide, in the Filters sheet on a phone.
async function pickBranchFailing(page: Page, width: number) {
  if (width > 760)
    return page
      .locator('.mb-bar')
      .getByRole('radio', { name: /^Failing/ })
      .click();
  const sheet = page.locator('#filter-sheet');
  const button = page.getByRole('button', { name: /^Filters/ });
  // The e2e spec retried the click while the page hydrated. A mounted
  // component has nothing to wait for.
  await button.click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole('radio', { name: /^Failing/ }).click();
  await page.getByRole('button', { name: /^Show \d+ result/ }).click();
}

// The pick still stands: pressed in the bar wide, counted on the button on a phone.
async function expectBranchFailingPicked(page: Page, width: number) {
  if (width > 760)
    return expect(
      page.locator('.mb-bar').getByRole('radio', { name: /^Failing/ }),
    ).toHaveAttribute('aria-checked', 'true');
  await expect(
    page.getByRole('button', { name: /^Filters \(1\)/ }),
  ).toBeVisible();
}

const refresh = (page: Page) =>
  page.getByRole('button', { name: 'Refresh now' });
const status = (page: Page) =>
  page.locator('[role="status"]').filter({ hasText: /^Nothing is/ });

for (const width of [1280, 390]) {
  test.describe(`Branches at ${width}px (#6126)`, () => {
    test('an emptied status pick stays, is named, and resets alone', async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const mock: Mock = {
        branches: [branch('acme/a', 'failed'), branch('acme/b', 'passed')],
        pulls: [],
      };
      await serve(page, mock);
      await page.goto('/');
      await pickBranchFailing(page, width);
      await expect(page.getByTestId('main-branch-row')).toHaveCount(1);

      // The last failing branch is fixed and the page reads again.
      mock.branches = [branch('acme/a', 'passed'), branch('acme/b', 'passed')];
      await refresh(page).focus();
      await refresh(page).click();

      await expect(page.getByTestId('main-branch-row')).toHaveCount(0);
      await expectBranchFailingPicked(page, width);
      await expect(page.getByTestId('no-match')).toContainText(
        'Nothing is failing.',
      );
      await expect(status(page)).toHaveText('Nothing is failing.');
      // Nothing moved focus on its own.
      await expect(refresh(page)).toBeFocused();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);

      await page.getByRole('button', { name: 'Show all statuses' }).click();
      await expect(page.getByTestId('main-branch-row')).toHaveCount(2);
      await expect(page.getByTestId('no-match')).toBeHidden();
      // Focus lands on the first pill wide, and on the Filters button on a
      // phone, where no pill is drawn. Both branches pass, so that first pill is
      // Passing, shown in place of All (#8585).
      await expect(
        width > 760
          ? page.locator('.mb-bar').getByRole('radio', { name: /^Passing/ })
          : page.getByRole('button', { name: /^Filters/ }),
      ).toBeFocused();
    });

    test('the other filters stay when one is reset, and the message goes when a row returns', async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const mock: Mock = {
        branches: [branch('acme/a', 'failed'), branch('acme/b', 'passed')],
        pulls: [],
      };
      await serve(page, mock);
      await page.goto('/');
      await pickBranchFailing(page, width);
      await page.getByRole('searchbox').fill('acme/b');
      await expect(page.getByTestId('no-match')).toContainText(
        'No branches match these filters: Status Failing, Search "acme/b".',
      );

      await page.getByRole('button', { name: 'Show all statuses' }).click();
      await expect(page.getByRole('searchbox')).toHaveValue('acme/b');
      await expect(page.getByTestId('main-branch-row')).toHaveCount(1);
    });
  });

  test.describe(`Branches returning rows at ${width}px (#6126)`, () => {
    test('a row that comes back shows under the same pick and the message goes', async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const mock: Mock = {
        branches: [branch('acme/a', 'failed'), branch('acme/b', 'passed')],
        pulls: [],
      };
      await serve(page, mock);
      await page.goto('/');
      await pickBranchFailing(page, width);
      mock.branches = [branch('acme/a', 'passed'), branch('acme/b', 'passed')];
      await refresh(page).click();
      await expect(page.getByTestId('no-match')).toBeVisible();

      mock.branches = [branch('acme/a', 'passed'), branch('acme/b', 'failed')];
      await refresh(page).click();
      await expect(page.getByTestId('no-match')).toBeHidden();
      await expect(page.getByTestId('main-branch-row')).toHaveCount(1);
      await expectBranchFailingPicked(page, width);
    });
  });

  test.describe(`Pull requests at ${width}px (#6126)`, () => {
    test('an emptied CI pick stays, is named, and resets alone', async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const mock: Mock = {
        branches: [],
        pulls: [pull(1, 'failure'), pull(2, 'success')],
      };
      await serve(page, mock);
      await page.goto('/pull-requests.html');
      await pickFailing(page, width);
      await expect(page.locator('#pr-rows > .row')).toHaveCount(1);

      // Another state stays, so the CI pills are still in the bar.
      mock.pulls = [pull(1, 'success'), pull(2, 'success'), pull(3, 'pending')];
      await refresh(page).click();

      await expect(page.locator('#pr-rows > .row')).toHaveCount(0);
      await expect(page.locator('#pr-no-results')).toContainText(
        'Nothing is failing.',
      );
      await expect(status(page)).toHaveText('Nothing is failing.');
      await expect(refresh(page)).toBeFocused();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);

      await page.getByRole('button', { name: 'Show all CI states' }).click();
      await expect(page.locator('#pr-rows > .row')).toHaveCount(3);
      // On a phone the pills are in the Filters sheet, so focus goes to the
      // button that opens it.
      await expect(
        width < 760
          ? page.getByRole('button', { name: /^Filters/ })
          : quickPill(page, 'All', 'ci'),
      ).toBeFocused();
    });

    test('a title search that empties the list is named and cleared alone', async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await serve(page, {
        branches: [],
        pulls: [pull(1, 'success'), pull(2, 'success')],
      });
      await page.goto('/pull-requests.html');
      await page.getByRole('combobox', { name: 'Filter by title' }).fill('zzz');

      await expect(page.locator('#pr-no-results')).toContainText(
        'No pull requests match these filters: Title "zzz".',
      );
      await expect(status(page)).toHaveCount(0);
      await page.getByRole('button', { name: 'Clear title search' }).click();
      await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
      await expect(
        page.getByRole('combobox', { name: 'Filter by title' }),
      ).toHaveValue('');
    });

    test(`the Issues page's own rules are named and reset (${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await serve(page, {
        branches: [],
        pulls: [],
        issues: [
          {
            forge: 'github',
            repo: 'acme/app',
            number: 1,
            url: 'https://example.com/acme/app/issues/1',
            title: 'Dependency Dashboard',
            housekeeping: true,
            createdAt: fresh(),
            updatedAt: fresh(),
          },
          {
            forge: 'github',
            repo: 'acme/docs',
            number: 3,
            url: 'https://example.com/acme/docs/issues/3',
            title: 'Dependency Dashboard',
            housekeeping: true,
            createdAt: fresh(),
            updatedAt: fresh(),
          },
        ],
      });
      await page.goto('/issues.html');
      await expect(page.locator('#issue-no-results')).toContainText(
        'No issues match these filters: Hide Dependency Dashboard.',
      );

      // A title search on top: clearing it alone leaves the rule named.
      await page
        .getByRole('combobox', { name: 'Filter by title' })
        .fill('dependency');
      await expect(page.locator('#issue-no-results')).toContainText(
        'Title "dependency", Hide Dependency Dashboard',
      );
      await page.getByRole('button', { name: 'Clear title search' }).click();
      await expect(page.locator('#issue-no-results')).toContainText(
        'Hide Dependency Dashboard',
      );

      await page
        .getByRole('button', { name: 'Show dependency dashboards' })
        .click();
      await expect(page.locator('#issue-rows > .row')).toHaveCount(2);
      await expect(
        page.locator('#issue-hide-dependency-dashboard'),
      ).toHaveAttribute('aria-pressed', 'false');
    });

    test(`a hidden-title pattern is named and cleared (${width}px)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await serve(page, {
        branches: [],
        pulls: [],
        issues: [
          {
            forge: 'github',
            repo: 'acme/app',
            number: 2,
            url: 'https://example.com/acme/app/issues/2',
            title: 'chore: bump',
            createdAt: fresh(),
            updatedAt: fresh(),
          },
        ],
      });
      await page.goto('/issues.html');
      await page.locator('#issue-hide-title-regex').fill('^chore');
      await expect(page.locator('#issue-no-results')).toContainText(
        'Hidden titles ^chore',
      );
      await page
        .getByRole('button', { name: 'Clear hidden-title pattern' })
        .click();
      await expect(page.locator('#issue-rows > .row')).toHaveCount(1);
      await expect(page.locator('#issue-hide-title-regex')).toHaveValue('');
      await expect(page.locator('#issue-hide-title-regex')).toBeFocused();
    });
  });
}
