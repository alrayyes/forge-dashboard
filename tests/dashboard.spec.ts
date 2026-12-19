import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import {
  clearLabels,
  labelButton,
  pickedLabels,
  toggleLabels,
} from './label-filter-helper';
import { type PillGroup, quickPill } from './quick-pills-helper';
import { landOnPullRequests, test } from './server-fixture';

interface MockItem {
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  labels: string[];
  createdAt: string;
  updatedAt: string;
  [key: string]: unknown;
}

// The forge filter is one of the quick filter pills (#678): toggle buttons
// with aria-pressed, in a role=group. Value '' is the "All" pill.
function forgeRadio(page: Page, value: string) {
  const name = { '': 'All', github: 'GitHub', forgejo: 'Forgejo' }[value];
  return page
    .locator('.quick-pills[data-group="forge"]')
    .getByRole('button', { name: new RegExp(`^${name}( \\d+)?$`) });
}

async function selectForge(page: Page, value: string) {
  await forgeRadio(page, value).click();
}

test.describe('dashboard page', () => {
  test.beforeEach(async ({ page }) => {
    // The dashboard page also opens a live-updates EventSource against
    // the real, unmocked /api/v1/dashboard/stream — any test that mocks
    // /api/v1/dashboard itself and then reloads can otherwise have a real
    // snapshot pushed over that stream silently overwrite the mocked one
    // applied a moment earlier, flipping a reload assertion straight from
    // correct to empty with no error in between (confirmed live across
    // three separate reload-based tests in this file). 404 here also
    // just matches this account's own real behavior for a user with no
    // background refresh running (see "a user with no background refresh
    // running yet" below) — this suite never saves real settings for
    // these per-test users, so the real endpoint would 404 anyway.
    await page.route('**/api/v1/dashboard/stream*', (route) =>
      route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'no background refresh is running yet',
        }),
      }),
    );
  });

  test('renders the board and answers real data from /api/v1/dashboard', {
    tag: '@smoke',
  }, async ({ page }) => {
    await landOnPullRequests(page);
    await expect(page.locator('h1')).toHaveText('Pull requests');
    await expect(page.locator('#result-count')).toHaveText(/\d/);
    // Issues have their own page (#827).
    await expect(page.locator('.board')).toHaveCount(1);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();

    expect(results.violations).toEqual([]);
  });

  test('a user with no background refresh running yet still sees the dashboard, with no error banner', async ({
    page,
  }) => {
    await landOnPullRequests(page);
    // GET /api/v1/dashboard/stream 404s until Settings has been saved once
    // (no Aggregator running yet) — EventSource retries that on
    // its own, silently, and the poll this page also runs keeps the
    // dashboard itself working regardless. Real bug shape this guards
    // against: an unhandled SSE failure surfacing as a visible error.
    const streamResponse = await page.request.get('/api/v1/dashboard/stream');
    expect(streamResponse.status()).toBe(404);

    await expect(page.locator('h1')).toHaveText('Pull requests');
    await expect(page.locator('#error-banner')).toHaveCount(0);
  });

  test('the footer links the repository as GitHub, with the mark, and has no Source link', async ({
    page,
  }) => {
    await landOnPullRequests(page);
    const footer = page.locator('footer');
    const link = footer.getByRole('link', {
      name: 'GitHub (opens in a new tab)',
      exact: true,
    });
    await expect(link).toHaveAttribute(
      'href',
      'https://github.com/alrayyes/forge-dashboard',
    );
    // The mark and the new-tab icon, both decoration.
    await expect(link.locator('svg[aria-hidden="true"]')).toHaveCount(2);
    await expect(footer.getByRole('link', { name: 'Source' })).toHaveCount(0);
  });

  test('the footer shows nothing version-related while /api/version is unresolved or fails', async ({
    page,
  }) => {
    // web/src/lib/Footer.svelte's resting/failure state — no version
    // text and no link, rather than an error or a stale value.
    await page.route('**/api/version', (route) =>
      route.fulfill({ status: 500 }),
    );
    await landOnPullRequests(page);

    await expect(page.locator('#footer-version')).toBeEmpty();
  });

  test('has no axe-core violations and no horizontal scroll at phone width, in light and dark', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await landOnPullRequests(page);
    await expect(page.locator('#result-count')).toHaveText(/\d/);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    const clientWidth = await page.evaluate(
      () => document.documentElement.clientWidth,
    );
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);

    // The dark scheme at the same width, loaded fresh with it emulated.
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await expect(page.locator('#result-count')).toHaveText(/\d/);

    const dark = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(dark.violations).toEqual([]);
  });

  test.describe('theme and filters persist across a reload', () => {
    test.beforeEach(async ({ page }) => {
      await page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github'), forgeHealth('forgejo')],
              pullRequests: [
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 1,
                  title: 'A GitHub PR',
                  url: 'https://example.com/1',
                  author: 'claude',
                  ci: 'success',
                  labels: [],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
                {
                  forge: 'forgejo',
                  repo: 'homelab/vps-docker',
                  number: 2,
                  title: 'A Forgejo PR',
                  url: 'https://example.com/2',
                  author: 'ryan',
                  ci: 'success',
                  labels: [],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ],
              issues: [],
            }),
          ),
        }),
      );
      await page.goto('/pull-requests.html');
      await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
    });

    test('the shared forge filter persists and applies to both pages, while the CI pills stay scoped to pull requests only', async ({
      page,
    }) => {
      await page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github'), forgeHealth('forgejo')],
              pullRequests: [
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 1,
                  title: 'A GitHub PR',
                  url: 'https://example.com/1',
                  author: 'claude',
                  ci: 'failure',
                  labels: [],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
                {
                  forge: 'forgejo',
                  repo: 'homelab/vps-docker',
                  number: 2,
                  title: 'A Forgejo PR',
                  url: 'https://example.com/2',
                  author: 'ryan',
                  ci: 'success',
                  labels: [],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ],
              issues: [
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 3,
                  title: 'A GitHub issue',
                  url: 'https://example.com/3',
                  author: 'claude',
                  labels: [],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
                {
                  forge: 'forgejo',
                  repo: 'homelab/vps-docker',
                  number: 4,
                  title: 'A Forgejo issue',
                  url: 'https://example.com/4',
                  author: 'ryan',
                  labels: [],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ],
            }),
          ),
        }),
      );
      await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
      await page.goto('/pull-requests.html');
      await expect(page.locator('#pr-rows > .row')).toHaveCount(2);

      // Forge is shared: picking one narrows the pull requests here...
      await selectForge(page, 'github');
      await expect(page.locator('#pr-rows > .row')).toHaveCount(1);

      // ...and the issues on their own page.
      await page.goto('/issues.html');
      await expect(page.locator('#issue-rows > .row')).toHaveCount(1);
      await expect(forgeRadio(page, 'github')).toHaveAttribute(
        'aria-pressed',
        'true',
      );

      // The CI pills have no equivalent on issues, so they stay scoped to the
      // pull requests page only. The groups are independent (#3734), so clear
      // the forge pick first: with every row on GitHub, Failing is shown only
      // when it narrows something.
      await page.goto('/pull-requests.html');
      await page
        .locator(
          '.filter-bar .quick-pills[data-group="forge"] [data-pill="all"]',
        )
        .click();
      await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
      await page.locator('.quick-pills [data-pill="failing"]').click();
      await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
      // Navigating before the save lands would race it against the next
      // page's own load of the saved state.
      await expect
        .poll(async () => {
          const resp = await page.request.get('/api/v1/settings/filter-state');
          return (await resp.json())?.pr?.ci;
        })
        .toBe('failing');
      await page.goto('/issues.html');
      await expect(page.locator('#issue-rows > .row')).toHaveCount(2);

      await page.goto('/pull-requests.html');
      await expect(
        page.locator('.quick-pills [data-pill="failing"]'),
      ).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
    });

    test('a discrete filter change saves to the server immediately, not just the cookie', async ({
      page,
    }) => {
      await selectForge(page, 'forgejo');
      await expect(page.locator('#pr-rows > .row')).toHaveCount(1);

      await expect
        .poll(
          async () => {
            const resp = await page.request.get(
              '/api/v1/settings/filter-state',
            );
            const body = await resp.json();
            return body?.shared?.forge;
          },
          { timeout: 1000 },
        )
        .toBe('forgejo');
    });

    test('typing in the Title filter debounces the server save, but the local cookie updates on every keystroke', async ({
      page,
    }) => {
      const titleFilter = page.locator(
        '.filter-bar .col-filter[data-col="title"]',
      );
      await titleFilter.pressSequentially('git', { delay: 20 });

      // The cookie (this page's own fast local cache) already has it,
      // synchronously, on every keystroke — checked directly rather than
      // via a reload, which would tear down the page's own pending
      // debounce timer below before it ever got to fire.
      await expect(async () => {
        const cookie = await page.evaluate(() => document.cookie);
        expect(cookie).toContain('forge-board-filters=');
      }).toPass({ timeout: 1000 });
      const cookieValue = await page.evaluate(() => {
        const match = document.cookie.match(/forge-board-filters=([^;]*)/);
        return match ? JSON.parse(decodeURIComponent(match[1])) : null;
      });
      expect(cookieValue?.shared?.title).toBe('git');

      // The server write is what's still debounced — shortly after the
      // last keystroke it hasn't landed yet...
      const soonAfter = await page.request.get('/api/v1/settings/filter-state');
      const soonBody = await soonAfter.json();
      expect(soonBody?.shared?.title).not.toBe('git');

      // ...but does land once the debounce window passes.
      await expect
        .poll(
          async () => {
            const resp = await page.request.get(
              '/api/v1/settings/filter-state',
            );
            const body = await resp.json();
            return body?.shared?.title;
          },
          { timeout: 2000 },
        )
        .toBe('git');
    });

    test('a filter set with no local cookie present still applies once the server value loads — a new browser, same account', async ({
      page,
    }) => {
      await selectForge(page, 'forgejo');
      await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
      await expect
        .poll(
          async () => {
            const resp = await page.request.get(
              '/api/v1/settings/filter-state',
            );
            const body = await resp.json();
            return body?.shared?.forge;
          },
          { timeout: 1000 },
        )
        .toBe('forgejo');

      // A brand-new browser for this same account has a valid session
      // but never had this page's own forge-board-filters cookie — only
      // the session cookie (who the server thinks this is) survives.
      await page.evaluate(() => {
        // biome-ignore lint/suspicious/noDocumentCookie: matches filters.js's own setCookie, which this test is deliberately bypassing to simulate a fresh browser.
        document.cookie = 'forge-board-filters=; max-age=0; path=/';
      });
      // The reload is the point: with the cookie gone, only the server
      // copy of the filter can bring it back.
      await page.reload();

      await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
      await expect(page.locator('#pr-rows > .row')).toContainText(
        'A Forgejo PR',
      );
      await expect(forgeRadio(page, 'forgejo')).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    });
  });

  test.describe('label click-to-filter', () => {
    test.beforeEach(async ({ page }) => {
      await page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github')],
              pullRequests: [],
              issues: [
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 1,
                  title: 'A bug report',
                  url: 'https://example.com/1',
                  author: 'claude',
                  labels: [{ name: 'kind/bug', color: 'd73a4a' }],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 2,
                  title: 'A feature request',
                  url: 'https://example.com/2',
                  author: 'claude',
                  labels: [{ name: 'kind/feature', color: 'a2eeef' }],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ],
            }),
          ),
        }),
      );
      await page.goto('/issues.html');
      await expect(page.locator('#issue-rows > .row')).toHaveCount(2);
    });

    test('a label chip is plain text: clicking it changes no filter, and axe finds nothing', async ({
      page,
    }) => {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);

      const bugChip = page
        .locator('#issue-rows .row', { hasText: 'A bug report' })
        .locator('.label-chip', { hasText: 'kind/bug' });
      expect(await bugChip.evaluate((el) => el.tagName)).toBe('SPAN');
      await expect(bugChip).toHaveCSS('cursor', 'auto');
      await expect(page.getByRole('button', { name: /kind\/bug/ })).toHaveCount(
        0,
      );

      const url = page.url();
      // Forced: the row's stretched title sits over the chip, as for a user.
      await bugChip.click({ force: true });

      await expect(page.locator('#issue-rows > .row')).toHaveCount(2);
      await expect(labelButton(page)).toHaveText('All labels');
      await expect(bugChip).not.toHaveClass(/active/);
      expect(page.url()).toBe(url);
    });

    test('label filtering is shared: picking a label on the issues page also filters the pull requests page', async ({
      page,
    }) => {
      // Label is one of the shared fields now — override the fixture with
      // a matching-labeled PR so this actually exercises the cross-board
      // effect, not just an already-empty PR board staying empty.
      await page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github')],
              pullRequests: [
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 3,
                  title: 'A PR fixing a bug',
                  url: 'https://example.com/3',
                  author: 'claude',
                  ci: 'success',
                  labels: [{ name: 'kind/bug', color: 'd73a4a' }],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 4,
                  title: 'An unrelated PR',
                  url: 'https://example.com/4',
                  author: 'claude',
                  ci: 'success',
                  labels: [],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ],
              issues: [
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 1,
                  title: 'A bug report',
                  url: 'https://example.com/1',
                  author: 'claude',
                  labels: [{ name: 'kind/bug', color: 'd73a4a' }],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 2,
                  title: 'A feature request',
                  url: 'https://example.com/2',
                  author: 'claude',
                  labels: [{ name: 'kind/feature', color: 'a2eeef' }],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ],
            }),
          ),
        }),
      );
      await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
      await page.goto('/pull-requests.html');
      await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
      await page.goto('/issues.html');
      await expect(page.locator('#issue-rows > .row')).toHaveCount(2);

      await toggleLabels(page, 'kind/bug');
      await expect(page.locator('#issue-rows > .row')).toHaveCount(1);

      // The label is shared state, so the pull request page is filtered
      // too (#827 split the two boards onto separate pages).
      await page.goto('/pull-requests.html');
      await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
      await expect(page.locator('#pr-rows > .row')).toContainText(
        'A PR fixing a bug',
      );
    });

    test('the label select lists labels actually on screen, and picking one filters and leaves the matching chip as it was', async ({
      page,
    }) => {
      const options = page.locator(
        '#shared-label-filter-panel .label-filter-option',
      );
      await expect(options).toHaveCount(2); // The two on screen.

      await toggleLabels(page, 'kind/bug');
      await expect(page.locator('#issue-rows > .row')).toHaveCount(1);
      await expect(page.locator('#issue-rows > .row')).toContainText(
        'A bug report',
      );
      const bugChip = page
        .locator('#issue-rows .row', { hasText: 'A bug report' })
        .locator('.label-chip', { hasText: 'kind/bug' });
      // The chip keeps its outlined look: no solid accent fill (#6949).
      await expect(bugChip).not.toHaveClass(/active/);
      await expect(bugChip).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

      await clearLabels(page);
      await expect(page.locator('#issue-rows > .row')).toHaveCount(2);
    });

    test('a label beyond the first three chips on an item is still clearable via the select, even with no chip on screen to click', async ({
      page,
    }) => {
      // Real bug this guards against: titleCell only ever renders the
      // first three labels per item. Filtering to a label that isn't
      // among an item's first three never renders a chip for it at all
      // — before the select existed, there was nothing left to click to
      // undo the filter.
      await page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github')],
              pullRequests: [],
              issues: [
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 1,
                  title: 'Many labels',
                  url: 'https://example.com/1',
                  author: 'claude',
                  labels: [
                    { name: 'a', color: 'd73a4a' },
                    { name: 'b', color: 'a2eeef' },
                    { name: 'c', color: '7057ff' },
                    { name: 'kind/buried', color: '008672' },
                  ],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
                // A second row, so the filter bar is drawn (#3670).
                {
                  forge: 'github',
                  repo: 'alrayyes/forge-dashboard',
                  number: 2,
                  title: 'Another issue',
                  url: 'https://example.com/2',
                  author: 'claude',
                  labels: [{ name: 'a', color: 'd73a4a' }],
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                },
              ],
            }),
          ),
        }),
      );
      await page.goto('/issues.html');
      await expect(page.locator('#issue-rows > .row')).toHaveCount(2);

      await toggleLabels(page, 'kind/buried');
      await expect(page.locator('#issue-rows > .row')).toHaveCount(1);
      // Only the first three labels render a chip — the filtered-on one
      // genuinely has no chip anywhere on screen right now.
      await expect(
        page.locator('#issue-rows .label-chip', { hasText: 'kind/buried' }),
      ).toHaveCount(0);

      // Still clearable, with no chip to click.
      await clearLabels(page);
      expect(await pickedLabels(page)).toEqual([]);
    });
  });

  test.describe('Dependency Dashboard filter', () => {
    var DEPENDENCY_DASHBOARD_ISSUE = {
      forge: 'github',
      repo: 'alrayyes/forge-dashboard',
      number: 1,
      title: 'Dependency Dashboard',
      url: 'https://example.com/1',
      author: 'renovate[bot]',
      labels: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    var REAL_ISSUE = {
      forge: 'github',
      repo: 'alrayyes/forge-dashboard',
      number: 2,
      title: 'A real bug report',
      url: 'https://example.com/2',
      author: 'someone',
      labels: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    function mockDashboard(
      page: Page,
      {
        pullRequests = [],
        issues = [],
      }: { pullRequests?: MockItem[]; issues?: MockItem[] } = {},
    ) {
      return page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github')],
              pullRequests,
              issues,
            }),
          ),
        }),
      );
    }

    test.beforeEach(async ({ page }) => {
      await mockDashboard(page, {
        issues: [DEPENDENCY_DASHBOARD_ISSUE, REAL_ISSUE],
      });
      await page.goto('/issues.html');
      // The default-on Hide Dependency Dashboard filter is already
      // narrowing the board, so the count reads "shown of total" rather
      // than the raw total — same as any other active filter.
      await expect(page.locator('#issue-count')).toHaveText('Showing 1 of 2');
      await expect(page.locator('#issue-rows > .row')).toHaveCount(1);
    });

    test('the choice persists across a reload', async ({ page }) => {
      await page.locator('#issue-hide-dependency-dashboard').uncheck();
      await expect(page.locator('#issue-rows > .row')).toHaveCount(2);

      await page.reload();

      await expect(
        page.locator('#issue-hide-dependency-dashboard'),
      ).not.toBeChecked();
      await expect(page.locator('#issue-rows > .row')).toHaveCount(2);
    });
  });

  test.describe('Clear filters button (#354)', () => {
    var PR_ONE = {
      forge: 'github',
      repo: 'alrayyes/forge-dashboard',
      number: 1,
      title: 'Add NTP alarm',
      url: 'https://example.com/1',
      author: 'ryan',
      draft: false,
      labels: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ci: 'success',
    };
    var PR_TWO = {
      forge: 'github',
      repo: 'alrayyes/wiki',
      number: 2,
      title: 'Fix build',
      url: 'https://example.com/2',
      author: 'someone-else',
      draft: false,
      labels: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      ci: 'failure',
    };
    var DEPENDENCY_DASHBOARD_ISSUE = {
      forge: 'github',
      repo: 'alrayyes/forge-dashboard',
      number: 3,
      title: 'Dependency Dashboard',
      url: 'https://example.com/3',
      author: 'renovate[bot]',
      labels: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    // The page ships its inputs in the served HTML and attaches their
    // handlers when the script mounts. A fill or click before that is lost,
    // so the button never changes. The live control's updated time showing means the first
    // load finished, which only happens once the script has mounted (#3472).
    async function boardReady(page: Page) {
      await expect(page.locator('.live-updated')).toBeVisible();
    }

    function mockDashboard(page: Page) {
      return page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github', { repoCount: 2 })],
              pullRequests: [PR_ONE, PR_TWO],
              issues: [DEPENDENCY_DASHBOARD_ISSUE],
            }),
          ),
        }),
      );
    }

    test.beforeEach(async ({ page }) => {
      await mockDashboard(page);
      await page.goto('/pull-requests.html');
      await boardReady(page);
    });

    test('the cleared state persists across a reload', async ({ page }) => {
      await page.fill('.filter-bar .col-filter[data-col="title"]', 'alarm');
      await page.getByRole('button', { name: 'Clear filters' }).click();

      await page.reload();
      await boardReady(page);

      await expect(page.locator('#clear-filters-button')).toBeHidden();
      await expect(
        page.locator('.filter-bar .col-filter[data-col="title"]'),
      ).toHaveValue('');
    });
  });
});

test.describe('login page', () => {
  // A signed-in visit is sent past the login page.
  test.beforeEach(async ({ context }) => {
    await context.clearCookies();
  });

  test('has no axe-core violations at desktop width, and none and no horizontal scroll at phone width', async ({
    page,
  }) => {
    await page.goto('/login.html');

    const desktop = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(desktop.violations).toEqual([]);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    const clientWidth = await page.evaluate(
      () => document.documentElement.clientWidth,
    );
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  });
});

// Quick filter pills and the "/" search shortcut (#678). Patterns: pills
// are toggle buttons with aria-pressed inside a labelled role=group
// (https://opensource.ebay.com/evo-web/components/filter-chip/accessibility,
// https://patternfly.org/2022.11/components/chip-group/accessibility);
// "/" focuses search like GitHub's own shortcut
// (https://docs.github.com/en/get-started/accessibility/keyboard-shortcuts).
test.describe('quick filter pills and "/" shortcut (#678)', () => {
  const now = new Date().toISOString();
  // A stand-in for the two answers the server gives each pull request
  // (readyToMerge, needsReview; internal/dashboard): the page only reads
  // them, so the fixture states them from the raw fields (#807).
  function pr(over: Record<string, unknown>) {
    const base = {
      forge: 'github',
      repo: 'alrayyes/app',
      number: 1,
      title: 'x',
      url: 'https://example.com/1',
      author: 'ryan',
      draft: false,
      ci: 'success',
      mergeStatus: 'mergeable',
      labels: [],
      createdAt: now,
      updatedAt: now,
      ...over,
    } as Record<string, unknown> & {
      draft: boolean;
      ci: string;
      mergeStatus: string;
      review?: { decision: string; requestedReviewers: number };
    };
    const outstanding =
      base.review?.decision === 'review_required' ||
      (base.review?.decision === 'none' && base.review.requestedReviewers > 0);
    return {
      ...base,
      readyToMerge:
        base.mergeStatus === 'mergeable' &&
        base.ci === 'success' &&
        !base.draft,
      needsReview: !base.draft && Boolean(outstanding),
    };
  }
  const PRS = [
    pr({ number: 1, title: 'Plain ready', ci: 'success' }),
    pr({ number: 2, title: 'Broken build', ci: 'failure' }),
    pr({ number: 3, title: 'Bump dep', author: 'dependabot[bot]' }),
    pr({
      number: 4,
      title: 'Renovate bump',
      author: 'renovate',
      ci: 'pending',
    }),
    pr({
      number: 5,
      title: 'Release 1.0',
      labels: [{ name: 'autorelease: pending' }],
      ci: 'pending',
    }),
    pr({ number: 6, title: 'Draft one', draft: true }),
    pr({
      number: 7,
      title: 'Forgejo PR',
      forge: 'forgejo',
      repo: 'ryan/infra',
      mergeStatus: 'conflicting',
    }),
    // Review state (#683): 8-11 have a known state, 6 (a draft), 1-5 and 7
    // have none, which must never match Needs Review.
    pr({
      number: 8,
      ci: 'pending',
      title: 'Awaiting review',
      review: {
        decision: 'review_required',
        approvals: 0,
        requestedReviewers: 1,
      },
    }),
    pr({
      number: 9,
      ci: 'pending',
      title: 'Nobody looked',
      review: { decision: 'none', approvals: 0, requestedReviewers: 0 },
    }),
    pr({
      number: 10,
      ci: 'pending',
      title: 'Approved already',
      review: { decision: 'approved', approvals: 1, requestedReviewers: 0 },
    }),
    pr({
      number: 11,
      ci: 'pending',
      title: 'Changes asked for',
      review: {
        decision: 'changes_requested',
        approvals: 0,
        requestedReviewers: 0,
      },
    }),
    pr({
      number: 12,
      ci: 'pending',
      title: 'Draft awaiting review',
      draft: true,
      review: {
        decision: 'review_required',
        approvals: 0,
        requestedReviewers: 1,
      },
    }),
    pr({
      number: 13,
      ci: 'pending',
      title: 'Reviewer asked, no rule',
      review: { decision: 'none', approvals: 0, requestedReviewers: 1 },
    }),
  ];
  // The Dependabot and Renovate pull requests (3, 4) are on the Bots page and
  // the release-please one (5) on the Releases page, not here.
  const LISTED = PRS.length - 3;
  const ISSUES = [
    {
      forge: 'github',
      repo: 'alrayyes/app',
      number: 110,
      title: 'An issue',
      url: 'https://example.com/10',
      author: 'ryan',
      labels: [],
      createdAt: now,
      updatedAt: now,
    },
  ];

  const pill = (page: Page, name: string, group?: PillGroup) =>
    quickPill(page, name, group);
  const rowTitles = (page: Page) => page.locator('#pr-rows > .row');

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/dashboard/stream*', (route) =>
      route.fulfill({ status: 404, body: '{}' }),
    );
    await page.route('**/api/v1/dashboard*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: now,
            forges: [forgeHealth('github'), forgeHealth('forgejo')],
            pullRequests: PRS,
            issues: ISSUES,
          }),
        ),
      }),
    );
    await page.goto('/pull-requests.html');
    await expect(rowTitles(page)).toHaveCount(LISTED);
  });

  test('quick filters leave the issues page alone, and disable a forge with no issue', async ({
    page,
  }) => {
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
    await pill(page, 'Failing').click();
    await page.goto('/issues.html');
    // The pull-request-only pill is not on the issues page, and the held pick
    // filters nothing there: the one issue is listed (#827).
    await expect(pill(page, 'Failing')).toHaveCount(0);
    await expect(page.locator('#issue-rows > .row')).toHaveCount(1);
    // The one issue is on GitHub, so Forgejo matches nothing (#6171).
    await expect(pill(page, 'All', 'forge')).toBeEnabled();
    await expect(pill(page, 'GitHub')).toBeEnabled();
    await expect(pill(page, 'Forgejo')).toBeDisabled();
  });

  test('the active pill survives a reload', async ({ page }) => {
    await pill(page, 'Failing').click();
    await expect(rowTitles(page)).toHaveCount(1);
    // The click sets the cookie at once and saves to the server in the
    // background. A reload before the save lands loads an older server copy
    // (#900), so wait for it like the other persistence tests do.
    await expect
      .poll(async () => {
        const resp = await page.request.get('/api/v1/settings/filter-state');
        return (await resp.json())?.pr?.ci;
      })
      .toBe('failing');
    await page.reload();
    await expect(pill(page, 'Failing')).toHaveAttribute('aria-pressed', 'true');
    await expect(rowTitles(page)).toHaveCount(1);
  });
});

test.describe('repo group headers: host and sync status (#679)', () => {
  const now = new Date().toISOString();
  function pr(over: Record<string, unknown>) {
    return {
      forge: 'github',
      repo: 'alrayyes/app',
      number: 1,
      title: 'x',
      url: 'https://github.com/alrayyes/app/pull/1',
      author: 'ryan',
      draft: false,
      ci: 'success',
      mergeStatus: 'mergeable',
      labels: [],
      createdAt: now,
      updatedAt: now,
      ...over,
    };
  }
  const PRS = [
    pr({ number: 1 }),
    pr({
      number: 2,
      forge: 'forgejo',
      repo: 'ryan/infra',
      url: 'https://git.internal.homelab/ryan/infra/pulls/2',
    }),
    pr({
      number: 3,
      repo: 'alrayyes/wiki',
      url: 'https://github.com/alrayyes/wiki/pull/3',
    }),
  ];
  const REPOS = [
    {
      forge: 'github',
      fullName: 'alrayyes/app',
      url: 'https://github.com/alrayyes/app',
      hasWebhook: true,
    },
    {
      forge: 'forgejo',
      fullName: 'ryan/infra',
      url: 'https://git.internal.homelab/ryan/infra',
      hasWebhook: false,
    },
  ];

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/dashboard/stream*', (route) =>
      route.fulfill({ status: 404, body: '{}' }),
    );
    await page.route('**/api/v1/dashboard*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: now,
            forges: [
              forgeHealth('github', { repoCount: 2 }),
              forgeHealth('forgejo'),
            ],
            repos: REPOS,
            pullRequests: PRS,
            issues: [],
          }),
        ),
      }),
    );
    await page.goto('/pull-requests.html');
    await expect(page.locator('#pr-rows > .row')).toHaveCount(PRS.length);
  });

  test('grouping is reachable and switchable by keyboard alone', async ({
    page,
  }) => {
    const select = page.getByRole('combobox', { name: 'Group rows by' });
    await select.focus();
    await page.keyboard.press('ArrowDown');
    await expect(select).toHaveValue('repo');
    await expect(page.locator('#pr-rows > h3.group-heading')).toHaveCount(3);
    await page.keyboard.press('ArrowUp');
    await expect(select).toHaveValue('');
    await expect(page.locator('#pr-rows > h3.group-heading')).toHaveCount(0);
  });
});
