import {
  allowedActionsFixture,
  installAllowedActionsStandIn,
  outputFor,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import table from '../../../../tests/generated/forge-capabilities.json';
import * as filters from '../../../../tests/label-filter-helper';
import {
  expect,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved from tests/issues-page.spec.ts (#5931): what each list page draws and
// offers over a stand-in server. The navigation between pages, the reload and
// the axe scans of the whole built page stay in that spec. The harness gives
// the test bodies the part of Playwright's API they were written in.

// #827: issues have their own page, /issues.html. The pull request page no
// longer lists them.

const offeredValues = onHarness(filters.offeredValues);

// What `forge-health-helper`, which imports Playwright, would build.
const forgeHealth = (forge: keyof typeof table.forges) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

// The label filter helpers wait and read with calls the harness has no need of
// elsewhere, so their part is here.
const pickButton = (page: Page, key: 'repo') =>
  page.locator(`#shared-${key}-filter-button`);

const pickPanel = (page: Page, key: 'repo') =>
  page.locator(`#shared-${key}-filter-panel`);

const labelChoices = async (page: Page) =>
  page
    .locator('#shared-label-filter-panel .label-filter-option span')
    .evaluateAll((names) => names.map((n) => n.textContent ?? ''));

// Leaves exactly this value picked.
async function pickOnly(page: Page, key: 'repo', value: string) {
  await pickButton(page, key).click();
  await pickPanel(page, key)
    .locator(`input[value="${value.toLowerCase()}"]`)
    .click();
  await pickButton(page, key).click();
}

async function clearPicks(page: Page, key: 'repo') {
  await pickButton(page, key).click();
  await pickPanel(page, key).locator('.label-filter-clear').click();
  await pickButton(page, key).click();
}

function makeIssue(number: number, overrides: object = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'alrayyes',
    labels: [],
    createdAt: new Date(Date.now() - number * 60_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    ...overrides,
  };
}

function makePR(number: number) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pulls/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
  };
}

// 12 real issues plus the Renovate dashboard, which the board hides by default.
const ISSUES = [
  ...Array.from({ length: 12 }, (_, i) =>
    makeIssue(i + 1, {
      repo: i < 7 ? 'alrayyes/forge-dashboard' : 'alrayyes/other-repo',
      title: i === 4 ? 'Needle in the haystack' : `Issue ${i + 1}`,
      author: i === 1 ? 'claude' : 'alrayyes',
      // Two labels, so the Label filter has a choice and stays in the bar.
      labels: [{ name: i % 2 ? 'bug' : 'docs', color: 'ededed' }],
    }),
  ),
  makeIssue(99, { title: 'Dependency Dashboard', author: 'renovate[bot]' }),
];

async function mockDashboard(
  page: Page,
  issues: unknown[] = ISSUES,
  pullRequests: unknown[] = [makePR(1), makePR(2)],
) {
  // This only installs the route; the caller loads the page.
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests,
          issues,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
}

test.describe('issues page (#827)', () => {
  // As the browser specs' context has it (tests/fixtures.ts): a mocked issue
  // gets the server's housekeeping flag, which the board hides by.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      // A stream that never connects: the real one isn't a fetch, so no route
      // would answer it.
      window.EventSource = class extends EventTarget {
        readyState = 0;
        close() {}
      } as unknown as typeof EventSource;
      installAllowedActionsStandIn(allowedActionsFixture, outputFor);
    });
  });

  test('the pull request page no longer lists issues', async ({ page }) => {
    await mockDashboard(page);
    await page.goto('/pull-requests.html');

    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await expect(page.locator('#issue-rows')).toHaveCount(0);
    await expect(page.locator('section[aria-label="Open issues"]')).toHaveCount(
      0,
    );
  });

  test('/issues.html lists the open issues and not the pull requests', async ({
    page,
  }) => {
    await mockDashboard(page);
    await page.goto('/issues.html');

    await expect(page.locator('#issue-rows > .row')).toHaveCount(12);
    await expect(page.locator('#pr-rows')).toHaveCount(0);
    await expect(page.locator('#result-count')).toContainText('12');
  });

  test('the issues page filters like pull requests: repo, title, author, label, forge', async ({
    page,
  }) => {
    await mockDashboard(page);
    const saved: string[] = [];
    await page.route('**/api/v1/settings/filter-state', (route: Route) => {
      if (route.request().method() === 'PUT') {
        saved.push(JSON.stringify(route.request().postDataJSON()));
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: '{}',
      });
    });
    await page.goto('/issues.html');
    await expect(page.locator('#issue-rows > .row')).toHaveCount(12);

    // Checked before the title narrows the list to one author and one label.
    for (const id of [
      '#shared-author-filter-button',
      '#shared-label-filter-button',
      '[data-col="created"]',
      '[data-col="updated"]',
    ]) {
      await expect(page.locator(id)).toBeVisible();
    }

    await pickOnly(page, 'repo', 'github:alrayyes/other-repo');
    await expect(page.locator('#issue-rows > .row')).toHaveCount(5);

    await clearPicks(page, 'repo');
    await page
      .getByRole('combobox', { name: 'Filter by title' })
      .fill('Needle');
    await expect(page.locator('#issue-rows > .row')).toHaveCount(1);
    await expect(page.locator('#issue-rows > .row')).toContainText('Needle');
    // The typed title is saved a moment later: let that land in this test, not
    // on the real server after it.
    await expect.poll(() => saved.at(-1)).toContain('"title":"needle"');
  });

  test('each page offers only the repos, authors and labels it actually lists (#1071)', async ({
    page,
  }) => {
    const prs = [
      {
        ...makePR(1),
        repo: 'alrayyes/pr-only',
        author: 'pr-author',
        labels: [{ name: 'pr-label', color: 'ff0000' }],
      },
    ];
    const issues = [
      makeIssue(1, {
        repo: 'alrayyes/issue-only',
        author: 'issue-author',
        labels: [{ name: 'issue-label', color: '00ff00' }],
      }),
    ];
    await mockDashboard(page, issues, prs);

    const values = (key: 'repo' | 'author') => offeredValues(page, key);

    await page.goto('/pull-requests.html');
    await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
    expect(await values('repo')).toEqual(['github:alrayyes/pr-only']);
    expect(await values('author')).toEqual(['github:pr-author']);
    expect(await labelChoices(page)).toEqual(['pr-label']);

    await page.goto('/issues.html');
    await expect(page.locator('#issue-rows > .row')).toHaveCount(1);
    expect(await values('repo')).toEqual(['github:alrayyes/issue-only']);
    expect(await values('author')).toEqual(['github:issue-author']);
    expect(await labelChoices(page)).toEqual(['issue-label']);
  });
});
