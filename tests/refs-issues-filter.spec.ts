import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// The references pick on Pull requests and Issues: it survives a reload, each
// page keeps its own, and it follows to the Bots page. Those need the server's
// saved filters and more than one page load. What one page shows and does with
// refs pills and the filter is tested in
// web/src/lib/page/dashboard-refs-filter.component.ts (#5931).
// https://github.com/alrayyes/forge-dashboard/issues/3612
// https://github.com/alrayyes/forge-dashboard/issues/3655
// https://github.com/alrayyes/forge-dashboard/issues/3657

const REPO = 'acme/app';
const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const issueLink = (number: number, relation: 'closes' | 'refs') => ({
  repo: REPO,
  number,
  relation,
  tracked: true,
  url: `https://example.com/i/${number}`,
  pageUrl: `/issues.html?issue=github/${REPO}/${number}`,
});

const prLink = (number: number, draft = false) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci: 'success',
  checks: { passed: 1, running: 0, waiting: 0, failed: 0 },
  awaitingWorkflowApproval: false,
  runAwaitingApproval: 'not_waiting',
});

function pr(
  number: number,
  title: string,
  closesIssues: unknown[] = [],
  refsIssues: unknown[] = [],
) {
  return {
    forge: 'github',
    repo: REPO,
    number,
    title,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: ago(60),
    updatedAt: ago(100 - number),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    closesIssues,
    refsIssues,
    shippedIn: [],
    mentionsIssues: [],
  };
}

function issue(
  number: number,
  title: string,
  linked: unknown[] = [],
  referenced: unknown[] = [],
) {
  return {
    forge: 'github',
    repo: REPO,
    number,
    title,
    url: `https://example.com/issues/${number}`,
    author: 'alrayyes',
    labels: [],
    createdAt: ago(number),
    updatedAt: ago(number),
    linkedPullRequests: linked,
    referencedByPullRequests: referenced,
    shippedIn: [],
    mentionedByPullRequests: [],
  };
}

// Issue 21 has a closing pull request, 22 a referencing one, 23 both, 24 none.
const ISSUES = [
  issue(21, 'Has a fix coming', [prLink(1)]),
  issue(22, 'Only mentioned by work', [], [prLink(2)]),
  issue(23, 'Fixed and referenced', [prLink(1)], [prLink(2), prLink(3)]),
  issue(24, 'Nobody on it'),
  issue(25, 'Draft fix and a reference', [prLink(5, true)], [prLink(2)]),
];
// Pull request 1 closes, 2 references, 3 references and closes, 4 neither.
const PRS = [
  pr(1, 'Fixes a bug', [issueLink(21, 'closes')]),
  pr(2, 'Part of a larger change', [], [issueLink(22, 'refs')]),
  pr(
    3,
    'Fixes one and touches another',
    [issueLink(23, 'closes')],
    [issueLink(22, 'refs')],
  ),
  pr(4, 'Standalone change'),
];

async function open(
  page: Page,
  path: string,
  issues: unknown[] = ISSUES,
  prs: unknown[] = PRS,
) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: prs,
          issues,
          openIssueCount: issues.length,
          repos: [],
          hiddenDrafts: 0,
          ...countFields(navCountsFor(prs as never, issues.length)),
        }),
      ),
    }),
  );
  await page.goto(path);
  // The segments are in the markup before the script wires them.
  await expect(page.locator('.row').first()).toBeVisible();
}

const bar = (page: Page) => page.locator('.filter-bar > .refs-group');
const choice = (page: Page, value: 'any' | 'yes' | 'closes' | 'refs' | 'no') =>
  bar(page).locator(`[data-ref="${value}"]`);
const prTitles = (page: Page) => page.locator('#pr-rows > .row .title-text');
const issueTitles = (page: Page) =>
  page.locator('#issue-rows > .row .title-text');

test.describe('Pull requests: references an issue', () => {
  // A browser test because the pick goes through the saved filters on the
  // server, the chip and a reload together; matching and counts are unit tested.
  test('Closes and Refs only split the linked pull requests, and persist', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html');
    await expect(choice(page, 'closes')).toContainText('2');
    await expect(choice(page, 'refs')).toContainText('1');

    await choice(page, 'closes').click();
    await expect(prTitles(page)).toHaveCount(2);
    await expect(page.locator('#pr-rows')).not.toContainText(
      'Part of a larger',
    );

    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() !== 'GET',
    );
    await choice(page, 'refs').click();
    await saved;
    await page.reload();
    await expect(choice(page, 'refs')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveCount(1);
    await expect(page.locator('#pr-rows')).toContainText('Part of a larger');
  });

  test('the pick survives a reload and Clear filters resets it', async ({
    page,
  }) => {
    await open(page, '/pull-requests.html');
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() !== 'GET',
    );
    await choice(page, 'yes').click();
    await saved;
    await page.reload();
    await expect(choice(page, 'yes')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveCount(3);

    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(choice(page, 'any')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveCount(4);
  });
});

test.describe('Issues: has a referencing pull request', () => {
  test('Closes and Refs only split the referenced issues, and persist', async ({
    page,
  }) => {
    await open(page, '/issues.html');
    await choice(page, 'closes').click();
    await expect(issueTitles(page)).toHaveCount(3);
    await expect(page.locator('#issue-rows')).not.toContainText(
      'Only mentioned by work',
    );

    const saved = page.waitForResponse(isSave);
    await choice(page, 'refs').click();
    await saved;
    await expect(issueTitles(page)).toHaveCount(1);
    await expect(page.locator('#issue-rows')).toContainText(
      'Only mentioned by work',
    );

    await page.reload();
    await expect(choice(page, 'refs')).toHaveAttribute('aria-checked', 'true');
    await expect(issueTitles(page)).toHaveCount(1);
  });

  test('stays offered when nothing matches, and the two pages keep their own pick', async ({
    page,
  }) => {
    await open(page, '/issues.html');
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() !== 'GET',
    );
    await choice(page, 'yes').click();
    await saved;

    await page.goto('/pull-requests.html');
    await expect(choice(page, 'any')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveCount(4);
  });
});

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const isSave = (r: { url(): string; request(): { method(): string } }) =>
  r.url().includes('/api/v1/settings/filter-state') &&
  r.request().method() !== 'GET';

// Two bot pull requests and two release ones, one of each referencing. Each
// referencing one only references an issue: a plain link, no closing keyword.
const mixed = [
  ...PRS,
  {
    ...pr(5, 'Bump a library', [], [issueLink(22, 'refs')]),
    author: 'dependabot[bot]',
    kind: 'dependency',
  },
  { ...pr(6, 'Bump another library'), kind: 'dependency' },
  {
    ...pr(7, 'Release 2.0.0', [], [issueLink(21, 'refs')]),
    kind: 'release',
  },
  { ...pr(8, 'Release 2.1.0'), kind: 'release' },
];

test.describe('the references pick made on Pull requests', () => {
  async function pickOnPullRequests(page: Page) {
    await open(page, '/pull-requests.html', ISSUES, mixed);
    const saved = page.waitForResponse(isSave);
    await choice(page, 'yes').click();
    await saved;
  }

  test('shows on the Bots page and Any clears it there', async ({ page }) => {
    await pickOnPullRequests(page);
    await page.goto('/bots.html');
    await expect(prTitles(page).first()).toBeVisible();

    await expect(choice(page, 'yes')).toHaveAttribute('aria-checked', 'true');
    await expect(prTitles(page)).toHaveText(['#5 Bump a library']);
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);

    const cleared = page.waitForResponse(isSave);
    await choice(page, 'any').click();
    await cleared;
    await expect(prTitles(page)).toHaveCount(2);

    await page.goto('/pull-requests.html');
    await expect(choice(page, 'any')).toHaveAttribute('aria-checked', 'true');
  });
});
