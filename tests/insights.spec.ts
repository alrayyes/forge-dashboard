import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { pickedValues, pickOnly, pickTexts } from './label-filter-helper';
import { rateLimit } from './rate-limit-mock';
import { landOnPullRequests, test } from './server-fixture';

interface RateLimit {
  limit: number;
  remaining: number;
  resetsAt: string;
  pollCost?: { state: 'known' | 'unknown'; points?: number };
}

interface PullRequestFixture {
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  labels: { name: string; color: string }[];
  createdAt: string;
  updatedAt: string;
  ci: string;
  queuedOnly?: boolean;
  failingCi?: boolean;
  kind?: 'release' | 'dependency';
}

interface IssueFixture {
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  labels: { name: string; color: string }[];
  createdAt: string;
  updatedAt: string;
}

function mockDashboard(
  page: Page,
  {
    pullRequests = [],
    issues = [],
    forges = [forgeHealth('github')],
  }: {
    pullRequests?: PullRequestFixture[];
    issues?: IssueFixture[];
    forges?: ReturnType<typeof forgeHealth>[];
  } = {},
) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges,
          pullRequests,
          issues,
        }),
      ),
    }),
  );
}

function pr(
  ci: string,
  overrides: Partial<PullRequestFixture> = {},
): PullRequestFixture {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 1,
    title: 'A pull request',
    url: 'https://github.com/alrayyes/forge-dashboard/pull/1',
    author: 'someone',
    draft: false,
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ci,
    ...overrides,
  };
}

function issue(overrides: Partial<IssueFixture> = {}): IssueFixture {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 1,
    title: 'An issue',
    url: 'https://github.com/alrayyes/forge-dashboard/issues/1',
    author: 'someone',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

function prsForRepo(repo: string, count: number) {
  return Array.from({ length: count }, (_, i) =>
    pr('success', { repo, number: i + 1 }),
  );
}

function hoursAgo(hours: number) {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

test.describe('insights page', () => {
  test('is reachable from a link in the dashboard header', async ({ page }) => {
    await landOnPullRequests(page);
    // Scoped to .app-nav (the header's own nav landmark): #645's mobile
    // bottom tab bar links to the same /insights.html href, and this
    // test is specifically about the header link, not the bottom bar.
    const link = page.locator('.app-nav a[href="/insights.html"]');
    await expect(link).toHaveCount(1);
    await link.click();
    await expect(page).toHaveURL(/\/insights\.html$/);
    await expect(page.locator('.insights-header h1')).toHaveText('Insights');
  });

  test("reads its data from /api/v1/dashboard alone, next to the layout's own settings calls", async ({
    page,
  }) => {
    const apiPaths = new Set<string>();
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (!url.pathname.startsWith('/api/')) return;
      // Only what the Insights page itself asks for. Signing in lands on the
      // dashboard, whose reads can land after this listener is attached
      // (#1428).
      if (new URL(r.frame().url()).pathname !== '/insights.html') return;
      apiPaths.add(url.pathname);
    });

    await page.goto('/insights.html');
    await expect(page.locator('.insights-header h1')).toHaveText('Insights');
    await expect.poll(() => apiPaths.has('/api/v1/dashboard')).toBe(true);
    await page.waitForLoadState('networkidle');
    // The shared layout reads these for every page; any other endpoint here
    // would be a second data source the charts don't declare.
    const layout = new Set([
      '/api/v1/dashboard',
      '/api/v1/auth/session',
      '/api/version',
      '/api/v1/settings/theme',
      '/api/v1/settings/timezone',
      '/api/v1/settings/filter-state',
      // The layout's heartbeat saying the tab is visible: plumbing, not a data read.
      '/api/v1/presence',
      // The layout's first-login setup gate: plumbing, not a data read.
      '/api/v1/setup',
      // The layout's service-status read (startup and visibility refresh): plumbing, not a data read.
      '/api/v1/status',
      // Time to close (#7420) counts issues closed in the last 90 days, which
      // the dashboard payload holds none of (it carries open ones). The card
      // declares this one read of its own.
      '/api/v1/issues/closed',
    ]);
    expect([...apiPaths].filter((p) => !layout.has(p))).toEqual([]);
  });

  test('charts the CI status mix across open pull requests, with a data table alongside', async ({
    page,
  }) => {
    await mockDashboard(page, {
      pullRequests: [
        pr('success'),
        pr('success'),
        pr('failure'),
        pr('pending'),
        pr('pending', { queuedOnly: true }),
        pr('none'),
      ],
    });

    await page.goto('/insights.html');

    await expect(
      page.locator('[data-ci-status="success"] .ci-count'),
    ).toHaveText('2');
    await expect(
      page.locator('[data-ci-status="failure"] .ci-count'),
    ).toHaveText('1');
    await expect(
      page.locator('[data-ci-status="pending"] .ci-count'),
    ).toHaveText('1');
    await expect(
      page.locator('[data-ci-status="queued"] .ci-count'),
    ).toHaveText('1');
    await expect(page.locator('[data-ci-status="none"] .ci-count')).toHaveText(
      '1',
    );

    // The chart is never the only way to read the numbers — a real table
    // carries the same counts for anyone who'd rather read than look at bars.
    const table = page.locator('#ci-status-table');
    await expect(table.locator('tbody tr')).toHaveCount(6);
  });

  // #1109: the bars already print their numbers, so a second visible table
  // with the same counts only repeated them. It stays for assistive tech.
  test('each chart keeps its table for screen readers only, not shown twice', async ({
    page,
  }) => {
    await mockDashboard(page, {
      pullRequests: [pr('success', { createdAt: hoursAgo(24 * 15) })],
      issues: [issue({ number: 1, createdAt: hoursAgo(2) })],
    });
    await page.goto('/insights.html');

    for (const [chart, table] of [
      ['#ci-status-chart', '#ci-status-table'],
      ['#pr-age-chart', '#pr-age-table'],
      ['#issue-age-chart', '#issue-age-table'],
    ]) {
      await expect(page.locator(chart)).toBeVisible();
      const box = await page.locator(table).locator('..').boundingBox();
      expect(
        box?.height ?? 0,
        `${table} is visually hidden`,
      ).toBeLessThanOrEqual(1);
      await expect(page.locator(`${table} tbody tr`).first()).toBeAttached();
    }
  });

  test('shows an explicit empty state with no open pull requests, not a blank or all-zero chart', async ({
    page,
  }) => {
    await mockDashboard(page, { pullRequests: [] });

    await page.goto('/insights.html');

    await expect(page.locator('#ci-status-empty')).toBeVisible();
    await expect(page.locator('#ci-status-chart')).toBeHidden();
  });

  // #6197: each count is a link to the list that shows the same number.
  test.describe('count links', () => {
    const failing = (number: number, overrides = {}) =>
      pr('failure', { number, repo: 'alrayyes/app', ...overrides });
    const data = {
      pullRequests: [
        failing(1),
        failing(2),
        failing(3),
        failing(4, { draft: true }),
        failing(5, { kind: 'dependency' }),
        failing(6, { kind: 'release' }),
        pr('pending', { number: 7, repo: 'alrayyes/app', failingCi: false }),
        pr('failure', { number: 8, repo: 'alrayyes/app', failingCi: false }),
      ],
      issues: [
        issue({ repo: 'alrayyes/app', number: 1 }),
        issue({
          repo: 'alrayyes/app',
          number: 2,
          title: 'Dependency Dashboard',
        }),
      ],
    };
    // The server leaves drafts out unless asked for them.
    const mock = (page: Page) =>
      page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github')],
              issues: data.issues,
              pullRequests: route.request().url().includes('includeDrafts=true')
                ? data.pullRequests
                : data.pullRequests.filter((p) => !p.draft),
            }),
          ),
        }),
      );

    for (const [name, path, rows] of [
      ['3 failing pull requests, show them', 'pull-requests', 3],
      ['1 failing bot pull request, show it', 'bots', 1],
      ['1 failing release pull request, show it', 'releases', 1],
      ['2 running pull requests, show them', 'pull-requests', 2],
      [
        '5 pull requests in alrayyes/app on GitHub, show them',
        'pull-requests',
        5,
      ],
      ['2 issues in alrayyes/app on GitHub, show them', 'issues', 2],
    ] as const) {
      test(`"${name}" opens that many rows`, async ({ page }) => {
        await mock(page);
        await page.goto('/insights.html');
        if (path === 'issues')
          await page.getByLabel('Hide Dependency Dashboard').uncheck();

        await page.getByRole('link', { name }).click();

        await expect(page).toHaveURL(new RegExp(`/${path}\\.html\\?`));
        const list = path === 'issues' ? '#issue-rows' : '#pr-rows';
        await expect(page.locator(`${list} > .row`)).toHaveCount(rows);
      });
    }

    for (const width of [390, 1280]) {
      test(`passes axe without overflow at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await mock(page);
        await page.goto('/insights.html');
        await expect(page.locator('.count-link').first()).toBeVisible();

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(results.violations).toEqual([]);
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        ).toBeLessThanOrEqual(0);
      });
    }
  });

  test.describe('busiest repos', () => {
    test('ranks issues separately from pull requests, not conflated into one number', async ({
      page,
    }) => {
      await mockDashboard(page, {
        pullRequests: prsForRepo('alrayyes/pr-heavy', 5),
        issues: [
          issue({ repo: 'alrayyes/issue-heavy', number: 1 }),
          issue({ repo: 'alrayyes/issue-heavy', number: 2 }),
        ],
      });

      await page.goto('/insights.html');

      const prRows = page.locator('#repo-pr-ranking .rank-row');
      await expect(prRows).toHaveCount(1);
      await expect(prRows.first()).toContainText('alrayyes/pr-heavy');
      await expect(prRows.first().locator('.rank-count')).toHaveText('5');

      const issueRows = page.locator('#repo-issue-ranking .rank-row');
      await expect(issueRows).toHaveCount(1);
      await expect(issueRows.first()).toContainText('alrayyes/issue-heavy');
      await expect(issueRows.first().locator('.rank-count')).toHaveText('2');
    });

    test('says how many more repos exist once the ranking is capped', async ({
      page,
    }) => {
      const pullRequests = Array.from({ length: 12 }, (_, i) =>
        prsForRepo(`alrayyes/repo-${i}`, 1),
      ).flat();
      await mockDashboard(page, { pullRequests });

      await page.goto('/insights.html');

      await expect(page.locator('#repo-pr-ranking .rank-row')).toHaveCount(10);
      await expect(page.locator('#repo-pr-ranking-more')).toContainText(
        '2 more',
      );
    });

    test('shows an explicit empty state for each list independently', async ({
      page,
    }) => {
      await mockDashboard(page, { pullRequests: [], issues: [] });

      await page.goto('/insights.html');

      await expect(page.locator('#repo-pr-ranking-empty')).toBeVisible();
      await expect(page.locator('#repo-issue-ranking-empty')).toBeVisible();
    });
  });

  test.describe('pull request age', () => {
    test('shows an explicit empty state with no open pull requests', async ({
      page,
    }) => {
      await mockDashboard(page, { pullRequests: [] });

      await page.goto('/insights.html');

      await expect(page.locator('#pr-age-empty')).toBeVisible();
      await expect(page.locator('#pr-age-chart')).toBeHidden();
    });
  });

  test.describe('issue age', () => {
    test('buckets open issues by age, each bar directly labeled with its count, separately from pull request age', async ({
      page,
    }) => {
      await mockDashboard(page, {
        pullRequests: [pr('success', { createdAt: hoursAgo(24 * 15) })], // 7-30 days
        issues: [
          issue({ number: 1, createdAt: hoursAgo(2) }), // <1 day
          issue({ number: 2, createdAt: hoursAgo(48) }), // 1-3 days
          issue({ number: 3, createdAt: hoursAgo(48) }), // 1-3 days
        ],
      });

      await page.goto('/insights.html');

      const issueChart = page.locator('#issue-age-chart');
      await expect(
        issueChart.locator('[data-age-bucket="lt1"] .age-count'),
      ).toHaveText('1');
      await expect(
        issueChart.locator('[data-age-bucket="1to3"] .age-count'),
      ).toHaveText('2');
      await expect(
        issueChart.locator('[data-age-bucket="7to30"] .age-count'),
      ).toHaveText('0');

      // The pull request age chart's own <1 day bucket must stay 0 — a
      // 7-30-day pull request should never bleed into the issue chart's
      // buckets or vice versa.
      const prChart = page.locator('#pr-age-chart');
      await expect(
        prChart.locator('[data-age-bucket="lt1"] .age-count'),
      ).toHaveText('0');
      await expect(
        prChart.locator('[data-age-bucket="7to30"] .age-count'),
      ).toHaveText('1');
    });

    test('shows an explicit empty state with no open issues', async ({
      page,
    }) => {
      await mockDashboard(page, { issues: [] });

      await page.goto('/insights.html');

      await expect(page.locator('#issue-age-empty')).toBeVisible();
      await expect(page.locator('#issue-age-chart')).toBeHidden();
    });
  });

  test.describe('rate-limit headroom', () => {
    test('shows remaining/limit as a proportion, directly labeled, for each budget a forge reports', async ({
      page,
    }) => {
      const resetsAt = new Date(Date.now() + 41 * 60 * 1000).toISOString();
      await mockDashboard(page, {
        forges: [
          forgeHealth('github', {
            repoCount: 3,
            graphqlBudget: { limit: 5000, remaining: 4321, resetsAt },
            restBudget: { limit: 5000, remaining: 4922, resetsAt },
          }),
        ],
      });

      await page.goto('/insights.html');

      const row = page.locator('[data-forge="github"]');
      const graphqlBudget = row.locator('[data-rate-limit-kind="GraphQL"]');
      const restBudget = row.locator('[data-rate-limit-kind="REST"]');
      await expect(graphqlBudget).toContainText('4,321');
      await expect(graphqlBudget).toContainText('5,000');
      await expect(restBudget).toContainText('4,922');
      await expect(restBudget).toContainText('5,000');
    });

    test("shows the last poll's own point cost for a GraphQL budget (#440), not just what's left", async ({
      page,
    }) => {
      const resetsAt = new Date(Date.now() + 41 * 60 * 1000).toISOString();
      await mockDashboard(page, {
        forges: [
          forgeHealth('github', {
            repoCount: 3,
            graphqlBudget: {
              limit: 5000,
              remaining: 4321,
              resetsAt,
              pollCost: { state: 'known', points: 7 },
            },
            restBudget: { limit: 5000, remaining: 4922, resetsAt },
          }),
        ],
      });

      await page.goto('/insights.html');

      const row = page.locator('[data-forge="github"]');
      const graphqlBudget = row.locator('[data-rate-limit-kind="GraphQL"]');
      const restBudget = row.locator('[data-rate-limit-kind="REST"]');
      await expect(graphqlBudget).toContainText('Last poll cost 7 points');
      // REST has no cost concept of its own (#440) — nothing to show.
      await expect(restBudget).not.toContainText('Last poll cost');
    });

    test('never words an unknown poll cost as zero points', async ({
      page,
    }) => {
      const resetsAt = new Date(Date.now() + 41 * 60 * 1000).toISOString();
      await mockDashboard(page, {
        forges: [
          forgeHealth('github', {
            graphqlBudget: {
              limit: 5000,
              remaining: 4321,
              resetsAt,
              pollCost: { state: 'unknown' },
            },
          }),
        ],
      });

      await page.goto('/insights.html');

      const graphqlBudget = page.locator(
        '[data-forge="github"] [data-rate-limit-kind="GraphQL"]',
      );
      await expect(graphqlBudget).toContainText('4,321');
      await expect(graphqlBudget).not.toContainText('Last poll cost');
      // "5,000 points left" is right and ends in "0 points".
      await expect(graphqlBudget).not.toContainText(/\b0 points/);
    });

    test("says a budget isn't reported, rather than showing a broken or zero-looking bar", async ({
      page,
    }) => {
      // Forgejo forges (GenericSource) only ever report a REST budget —
      // they make no GraphQL calls (#361) — so GraphQL reads as "not
      // reported" here even though the forge itself is otherwise healthy.
      await mockDashboard(page, {
        forges: [forgeHealth('forgejo', { repoCount: 2 })],
      });

      await page.goto('/insights.html');

      const row = page.locator('[data-forge="forgejo"]');
      const graphqlBudget = row.locator('[data-rate-limit-kind="GraphQL"]');
      const restBudget = row.locator('[data-rate-limit-kind="REST"]');
      await expect(row).toContainText('Not reported.');
      await expect(graphqlBudget).toHaveCount(0);
      await expect(restBudget).toHaveCount(0);
      await expect(row.locator('.rate-limit-bar')).toHaveCount(0);
    });

    test('an exhausted budget is called out as exceeded, styled distinctly from a merely low one', async ({
      page,
    }) => {
      const resetsAt = new Date(Date.now() + 90 * 1000).toISOString();
      await mockDashboard(page, {
        forges: [
          forgeHealth('github', {
            repoCount: 3,
            restBudget: rateLimit(5000, 0, resetsAt),
          }),
        ],
      });

      await page.goto('/insights.html');

      const budget = page.locator(
        '[data-forge="github"] [data-rate-limit-kind="REST"]',
      );
      await expect(budget).toHaveClass(/rl-exhausted/);
      await expect(budget.locator('.rate-limit-reset')).toContainText(
        'Rate limit exceeded',
      );
    });
  });

  test.describe('filters', () => {
    test('the shared repo filter scopes both the pull request and issue charts at once', async ({
      page,
    }) => {
      await mockDashboard(page, {
        pullRequests: [
          pr('success', { repo: 'alrayyes/one' }),
          pr('failure', { repo: 'alrayyes/two' }),
        ],
        issues: [
          issue({ repo: 'alrayyes/one', number: 10 }),
          issue({ repo: 'alrayyes/two', number: 11 }),
        ],
      });

      await page.goto('/insights.html');
      await expect(page.locator('#repo-pr-ranking .rank-row')).toHaveCount(2);
      await expect(page.locator('#repo-issue-ranking .rank-row')).toHaveCount(
        2,
      );

      await pickOnly(page, 'repo', 'github:alrayyes/one');

      // Repo is shared — narrowing it scopes both entity types together,
      // not just the one whose chart happens to visualize it.
      await expect(page.locator('#repo-pr-ranking .rank-row')).toHaveCount(1);
      await expect(page.locator('#repo-pr-ranking .rank-row')).toContainText(
        'alrayyes/one',
      );
      await expect(page.locator('#repo-issue-ranking .rank-row')).toHaveCount(
        1,
      );
      await expect(page.locator('#repo-issue-ranking .rank-row')).toContainText(
        'alrayyes/one',
      );
      await expect(
        page.locator('[data-ci-status="success"] .ci-count'),
      ).toHaveText('1');
      await expect(
        page.locator('[data-ci-status="failure"] .ci-count'),
      ).toHaveText('0');

      // Never refetched — a filter change re-renders from the snapshot
      // already in hand.
    });

    test('the shared author filter scopes both the pull request and issue charts at once', async ({
      page,
    }) => {
      await mockDashboard(page, {
        pullRequests: [
          pr('success', { repo: 'alrayyes/one', author: 'alice' }),
          pr('success', { repo: 'alrayyes/two', author: 'bob' }),
        ],
        issues: [
          issue({ repo: 'alrayyes/one', number: 10, author: 'alice' }),
          issue({ repo: 'alrayyes/two', number: 11, author: 'bob' }),
        ],
      });

      await page.goto('/insights.html');
      await expect(page.locator('#repo-issue-ranking .rank-row')).toHaveCount(
        2,
      );
      await expect(page.locator('#repo-pr-ranking .rank-row')).toHaveCount(2);

      await pickOnly(page, 'author', 'github:alice');

      await expect(page.locator('#repo-issue-ranking .rank-row')).toHaveCount(
        1,
      );
      await expect(page.locator('#repo-issue-ranking .rank-row')).toContainText(
        'alrayyes/one',
      );
      await expect(page.locator('#repo-pr-ranking .rank-row')).toHaveCount(1);
      await expect(page.locator('#repo-pr-ranking .rank-row')).toContainText(
        'alrayyes/one',
      );
    });

    test('repo, author, and label options are populated from the combined pull request and issue data', async ({
      page,
    }) => {
      await mockDashboard(page, {
        pullRequests: [
          pr('success', {
            repo: 'alrayyes/one',
            author: 'alice',
            labels: [{ name: 'bug', color: 'd73a4a' }],
          }),
        ],
        issues: [issue({ repo: 'alrayyes/two', author: 'bob' })],
      });

      await page.goto('/insights.html');
      await expect(page.locator('#repo-pr-ranking .rank-row')).toHaveCount(1);

      await expect
        .poll(() => pickTexts(page, 'repo'))
        .toEqual(['alrayyes/one', 'alrayyes/two']);
      await expect
        .poll(() => pickTexts(page, 'author'))
        .toEqual(['alice', 'bob']);
      await expect(
        page.locator('#shared-label-filter-panel .label-filter-option'),
      ).toHaveText(['bug']);
    });

    test('a filter set on the main dashboard already applies here — the same cookie, not a separate preference', async ({
      page,
      context,
    }) => {
      await context.addCookies([
        {
          name: 'forge-board-filters',
          value: JSON.stringify({ shared: { repo: 'github:alrayyes/one' } }),
          domain: 'localhost',
          path: '/',
        },
      ]);
      await mockDashboard(page, {
        pullRequests: [
          pr('success', { repo: 'alrayyes/one' }),
          pr('failure', { repo: 'alrayyes/two' }),
        ],
      });

      await page.goto('/insights.html');

      await expect(page.locator('#repo-pr-ranking .rank-row')).toHaveCount(1);
      await expect(page.locator('#repo-pr-ranking .rank-row')).toContainText(
        'alrayyes/one',
      );
      await expect
        .poll(() => pickedValues(page, 'repo'))
        .toEqual(['github:alrayyes/one']);
    });

    test('a status/created/updated filter left in the cookie by the main dashboard has no effect here', async ({
      page,
      context,
    }) => {
      // The main dashboard's own shared bar and PR board persist these —
      // a real user could easily have filtered to "Failing", or to
      // recently-created, there before ever opening Insights. If any of
      // this leaked through, the CI status chart and the age histograms
      // (which each already visualize one of these exact dimensions)
      // would look broken instead of useful.
      await context.addCookies([
        {
          name: 'forge-board-filters',
          value: JSON.stringify({
            shared: { created: '1440', updated: '1440' },
            pr: { status: 'failure' },
          }),
          domain: 'localhost',
          path: '/',
        },
      ]);
      await mockDashboard(page, {
        pullRequests: [
          pr('success', { createdAt: hoursAgo(24 * 60) }),
          pr('failure', { createdAt: hoursAgo(24 * 60) }),
          pr('pending', { createdAt: hoursAgo(24 * 60) }),
        ],
      });

      await page.goto('/insights.html');

      await expect(
        page.locator('[data-ci-status="success"] .ci-count'),
      ).toHaveText('1');
      await expect(
        page.locator('[data-ci-status="failure"] .ci-count'),
      ).toHaveText('1');
      await expect(
        page.locator('[data-ci-status="pending"] .ci-count'),
      ).toHaveText('1');
      // 60 days old, well past every named bucket — if "updated: 1440"
      // (< 24h) had leaked through as a created-at filter too, this would
      // show 0 instead.
      await expect(
        page.locator('[data-age-bucket="30plus"] .age-count'),
      ).toHaveText('3');
    });

    test('the Hide Dependency Dashboard checkbox defaults on, toggles both ways, and persists across a reload', async ({
      page,
    }) => {
      await mockDashboard(page, {
        issues: [
          issue({
            number: 20,
            title: 'Dependency Dashboard',
            author: 'renovate[bot]',
          }),
          issue({ number: 21, title: 'A real issue' }),
        ],
      });

      await page.goto('/insights.html');
      const toggle = page.locator('#issue-hide-dependency-dashboard');
      await expect(toggle).toBeChecked();
      await expect(page.locator('#repo-issue-ranking .rank-row')).toHaveCount(
        1,
      );
      await expect(
        page
          .locator('#issue-age-chart')
          .locator('[data-age-bucket="lt1"] .age-count'),
      ).toHaveText('1');

      await toggle.uncheck();
      await expect(page.locator('#repo-issue-ranking .rank-row')).toHaveCount(
        1,
      );
      // Still 1 row (one repo), but now its count includes both issues.
      await expect(
        page.locator('#repo-issue-ranking .rank-row .rank-count'),
      ).toHaveText('2');

      await page.reload();
      await expect(toggle).not.toBeChecked();
      await expect(
        page.locator('#repo-issue-ranking .rank-row .rank-count'),
      ).toHaveText('2');
    });
  });

  test.describe('filter card on a phone (3189)', () => {
    // In the phone layout the bar is a column, so a flex-basis of 130px on a
    // control is a height. Each control must take its own height instead.
    async function open(page: Page, width: number) {
      await page.setViewportSize({ width, height: 900 });
      // Two repos, authors and labels, so every pick filter stays in the bar.
      await mockDashboard(
        page,
        dashboardBody({
          pullRequests: [
            pr('success', { labels: [{ name: 'docs', color: 'ededed' }] }),
            pr('failure', {
              number: 2,
              forge: 'forgejo',
              repo: 'alrayyes/other',
              author: 'other',
              labels: [{ name: 'bug', color: 'ededed' }],
            }),
          ],
          issues: [issue()],
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
        }),
      );
      await page.goto('/insights.html');
      await expect(
        page.locator('[data-ci-status="success"] .ci-count'),
      ).toHaveText('1');
      // A phone folds the controls behind a Filters button (#6213).
      if (width <= 760)
        await page
          .getByRole('button', { name: 'Filters', exact: true })
          .click();
    }

    test('the Title input is 44px tall and the gap above it is the bar gap', async ({
      page,
    }) => {
      await open(page, 390);
      const title = page.locator('.filter-bar input[data-col="title"]');
      const box = await title.boundingBox();
      expect(box?.height).toBe(44);
      const previous = await title.evaluate((el) => {
        // The input sits in its search wrap, beside the clear button (#4144).
        const wrap = el.closest('.search-wrap') as HTMLElement;
        const prev = wrap.previousElementSibling as HTMLElement;
        return prev.getBoundingClientRect().bottom;
      });
      expect((box?.y ?? 0) - previous).toBe(8);
    });

    test('every control sits the bar gap below the one before it', async ({
      page,
    }) => {
      await open(page, 390);
      const rects = await page.evaluate(() =>
        Array.from(document.querySelector('.filter-bar')?.children ?? [])
          .filter((el) => el.tagName !== 'DATALIST')
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom };
          }),
      );
      for (let i = 1; i < rects.length; i++) {
        expect(rects[i].top - rects[i - 1].bottom).toBe(8);
      }
    });

    test('the Title input keeps its compact height at 820px', async ({
      page,
    }) => {
      await open(page, 820);
      const box = await page
        .locator('.filter-bar input[data-col="title"]')
        .boundingBox();
      expect(Math.round(box?.height ?? 0)).toBe(29);
    });
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 768, 1280]) {
      test(`the Queued bar passes axe in ${scheme} at ${width}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: scheme });
        await mockDashboard(page, {
          pullRequests: [pr('pending', { queuedOnly: true })],
        });
        await page.goto('/insights.html');
        await expect(
          page.locator('[data-ci-status="queued"] .ci-count'),
        ).toHaveText('1');

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }

  test('has no axe-core violations at desktop width, with real chart content present', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      dashboardBody({
        forges: [
          forgeHealth('github', {
            repoCount: 3,
            restBudget: {
              limit: 5000,
              remaining: 4922,
              resetsAt: new Date(Date.now() + 41 * 60 * 1000).toISOString(),
            },
          }),
          forgeHealth('forgejo'),
        ],
        pullRequests: [
          pr('success'),
          pr('failure'),
          pr('pending'),
          pr('none', { repo: 'alrayyes/other' }),
        ],
        issues: [issue(), issue({ repo: 'alrayyes/other', number: 2 })],
      }),
    );
    await page.goto('/insights.html');
    await expect(
      page.locator('[data-ci-status="success"] .ci-count'),
    ).toHaveText('1');
    await expect(page.locator('#repo-pr-ranking .rank-row')).toHaveCount(2);
    await expect(page.locator('[data-forge="forgejo"]')).toContainText(
      'Not reported',
    );

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('has no axe-core violations and no horizontal scroll at phone width', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockDashboard(
      page,
      dashboardBody({
        forges: [
          forgeHealth('github', {
            repoCount: 3,
            restBudget: {
              limit: 5000,
              remaining: 4922,
              resetsAt: new Date(Date.now() + 41 * 60 * 1000).toISOString(),
            },
          }),
          forgeHealth('forgejo'),
        ],
        pullRequests: [
          pr('success'),
          pr('failure'),
          pr('pending'),
          pr('none', { repo: 'alrayyes/other' }),
        ],
        issues: [issue(), issue({ repo: 'alrayyes/other', number: 2 })],
      }),
    );
    await page.goto('/insights.html');
    await expect(
      page.locator('[data-ci-status="success"] .ci-count'),
    ).toHaveText('1');
    await expect(page.locator('#repo-pr-ranking .rank-row')).toHaveCount(2);

    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    const clientWidth = await page.evaluate(
      () => document.documentElement.clientWidth,
    );
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth + 1);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
