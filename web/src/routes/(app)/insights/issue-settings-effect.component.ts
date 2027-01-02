import { beforeEach } from 'vitest';
import {
  expect,
  type Page,
  type Route,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import { dashboardBody } from '../../../../../tests/dashboard-body-helper';
import table from '../../../../../tests/generated/forge-capabilities.json';

// #1630: what the two Settings values do to the Issues page and to Insights.
// The server removes the matching issues and says how many in
// settingsHiddenIssueCount; the pages only stop drawing the fields the
// settings replace and say how many are hidden. /api/v1/dashboard is a
// stand-in shaped like api/openapi.yaml.
//
// Moved from tests/issue-settings-effect.spec.ts (#5931) with the test bodies
// kept. What stayed there needs a real reload over the saved filters, a move
// between pages, the app's layout or the assembled page.
// https://github.com/alrayyes/forge-dashboard/issues/1630

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = {
  forge: 'github',
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges.github },
};

// A stream that never opens, as the aborted route left the spec's.
beforeEach(() => {
  window.EventSource = class {
    readyState = 0;
    close() {}
    addEventListener() {}
  } as unknown as typeof EventSource;
});

function issue(number: number, title: string) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://example.com/issues/${number}`,
    author: 'ryan',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

interface Stand {
  hideDependencyDashboard: boolean;
  ignoredTitles: string[];
  hidden: number | undefined;
  pullRequests: Record<string, unknown>[];
}

async function standIn(page: Page, init: Partial<Stand> = {}) {
  const stand: Stand = {
    hideDependencyDashboard: false,
    ignoredTitles: [],
    hidden: undefined,
    pullRequests: [],
    ...init,
  };
  // The Insights charts of closed items read their own routes. Nothing here is
  // about them, so there is nothing at either.
  await page.route('**/closed/compact*', (route: Route) =>
    route.fulfill({ status: 404 }),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) => {
    const issues = [issue(1, 'Fix the login page'), issue(2, 'Add dark mode')];
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth],
          pullRequests: stand.pullRequests,
          issues,
          openIssueCount: issues.length,
          hideDependencyDashboard: stand.hideDependencyDashboard,
          ignoredTitlesSet: stand.ignoredTitles.length > 0,
          ...(stand.hidden === undefined
            ? {}
            : { settingsHiddenIssueCount: stand.hidden }),
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    });
  });
  return stand;
}

const dependencyBox = (page: Page) =>
  page.getByRole('button', { name: 'Hide Dependency Dashboard' });
const patternBox = (page: Page) =>
  page.getByRole('textbox', { name: 'Hide titles matching (regex)' });
const note = (page: Page) => page.locator('#issue-hidden-count');
const rows = (page: Page) => page.locator('#issue-rows > .row');

test.describe('Issues page follows the settings (#1630)', () => {
  test('with nothing set, both fields are drawn and there is no note', async ({
    page,
  }) => {
    await standIn(page);
    await page.goto('/issues.html');
    await expect(rows(page)).toHaveCount(2);
    await expect(dependencyBox(page)).toBeVisible();
    await expect(patternBox(page)).toBeVisible();
    await expect(note(page)).toHaveText('0 hidden');
    await expect(note(page).getByRole('link')).toHaveCount(0);
  });

  test('a snapshot without the flags reads as nothing set', async ({
    page,
  }) => {
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [],
            pullRequests: [],
            issues: [issue(1, 'Fix the login page')],
            repos: [],
          }),
        ),
      }),
    );
    await page.goto('/issues.html');
    await expect(rows(page)).toHaveCount(1);
    await expect(dependencyBox(page)).toBeVisible();
    await expect(patternBox(page)).toBeVisible();
  });

  test('the Dependency Dashboard setting removes that checkbox only', async ({
    page,
  }) => {
    await standIn(page, { hideDependencyDashboard: true });
    await page.goto('/issues.html');
    await expect(rows(page)).toHaveCount(2);
    await expect(dependencyBox(page)).toBeHidden();
    await expect(patternBox(page)).toBeVisible();
  });

  test('a non-empty list removes the pattern box only', async ({ page }) => {
    await standIn(page, { ignoredTitles: ['^Weekly report'] });
    await page.goto('/issues.html');
    await expect(rows(page)).toHaveCount(2);
    await expect(patternBox(page)).toBeHidden();
    await expect(dependencyBox(page)).toBeVisible();
  });

  test('says how many the settings hide and links to Settings', async ({
    page,
  }) => {
    await standIn(page, {
      hideDependencyDashboard: true,
      ignoredTitles: ['^Weekly report'],
      hidden: 3,
    });
    await page.goto('/issues.html');
    await expect(note(page)).toHaveText('3 hidden');
    await expect(
      note(page).getByRole('link', { name: '3 hidden' }),
    ).toHaveAttribute('href', /\/settings(\.html)?#issue-settings$/);
  });

  test('a count of 0 reads as plain text, not a link', async ({ page }) => {
    await standIn(page, { hideDependencyDashboard: true, hidden: 0 });
    await page.goto('/issues.html');
    await expect(rows(page)).toHaveCount(2);
    await expect(note(page)).toHaveText('0 hidden');
    await expect(note(page).getByRole('link')).toHaveCount(0);
  });

  test('Clear filters leaves the settings alone', async ({ page }) => {
    await standIn(page, {
      hideDependencyDashboard: true,
      ignoredTitles: ['^Weekly report'],
      hidden: 2,
    });
    await page.goto('/issues.html');
    await expect(note(page)).toBeVisible();
    const title = page.locator('.col-filter[data-col="title"]').first();
    await title.fill('login');
    const clear = page.locator('#clear-filters-button');
    await expect(clear).toBeEnabled();
    await clear.click();
    await expect(title).toHaveValue('');
    await expect(dependencyBox(page)).toBeHidden();
    await expect(patternBox(page)).toBeHidden();
    await expect(note(page)).toHaveText('2 hidden');
  });
});

test.describe('Insights follows the settings (#1630)', () => {
  test('draws its Dependency Dashboard checkbox with the setting off', async ({
    page,
  }) => {
    await standIn(page);
    await page.goto('/insights.html');
    await expect(
      page.locator('#issue-hide-dependency-dashboard'),
    ).toBeVisible();
  });

  test('does not draw it with the setting on', async ({ page }) => {
    await standIn(page, { hideDependencyDashboard: true, hidden: 5 });
    await page.goto('/insights.html');
    // The chart is drawn from the snapshot, which the checkbox also waits for.
    await expect(page.locator('#issue-age-chart')).toBeVisible();
    await expect(page.locator('#issue-hide-dependency-dashboard')).toBeHidden();
    // The page mounted again, as a reload draws it.
    await page.goto('/insights.html');
    // The chart is drawn from the snapshot, which the checkbox also waits for.
    await expect(page.locator('#issue-age-chart')).toBeVisible();
    await expect(page.locator('#issue-hide-dependency-dashboard')).toBeHidden();
  });

  test('a list alone leaves the checkbox', async ({ page }) => {
    await standIn(page, { ignoredTitles: ['^Weekly report'], hidden: 1 });
    await page.goto('/insights.html');
    await expect(
      page.locator('#issue-hide-dependency-dashboard'),
    ).toBeVisible();
  });
});
