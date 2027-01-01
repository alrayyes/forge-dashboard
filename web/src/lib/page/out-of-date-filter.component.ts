import { beforeEach } from 'vitest';
import {
  allowedActionsFixture,
  installAllowedActionsStandIn,
  outputFor,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import capabilities from '../../../../tests/generated/forge-capabilities.json';
import {
  quickPill as findPill,
  type PillGroup,
} from '../../../../tests/quick-pills-helper';
import {
  AxeBuilder,
  expect,
  type Locator,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// An Out of date badge on every pull request that is behind its base, and a
// quick filter that lists them. The page holds no rule of its own: the badge
// and the filter both read the `behind` field the rows already carry, and a
// pull request with nothing left to merge (`empty`) gets neither.
//
// Moved whole from tests/out-of-date-filter.spec.ts (#5931): the pull request
// and Bots views only read what a stand-in server answers. The harness gives
// the test bodies the part of Playwright's API they were written in. A reload
// is a new mount over the same cookie and the stand-in's copy of the filters.

// As tests/fixtures.ts does for every page: the fields a mocked pull request
// leaves out, `outOfDate` among them, come from the server's generated table.
beforeEach(() =>
  installAllowedActionsStandIn(allowedActionsFixture, outputFor),
);

// The server's copy of the person's filters: what the page last sent.
let saved: { pr?: { merge?: string } } = {};

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = (forge: keyof typeof capabilities.forges) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    ...overrides,
  };
}

const PULLS = [
  makePR(1, { title: 'Alpha behind', behind: true }),
  makePR(2, { title: 'Bravo current' }),
  makePR(3, { title: 'Charlie empty behind', behind: true, empty: true }),
  makePR(4, { title: 'Delta draft behind', behind: true, draft: true }),
];

const BOTS = [
  makePR(11, {
    title: 'Dependabot behind',
    author: 'dependabot[bot]',
    kind: 'dependency',
    behind: true,
    allowedActions: [
      { action: 'bot_rebase', allowed: true },
      { action: 'bot_recreate' },
    ],
  }),
  makePR(12, {
    title: 'Renovate behind',
    author: 'renovate[bot]',
    kind: 'dependency',
    behind: true,
    allowedActions: [{ action: 'bot_rebase', allowed: true }],
  }),
  makePR(13, {
    title: 'Bot behind without a rebase',
    author: 'dependabot[bot]',
    kind: 'dependency',
    behind: true,
  }),
  makePR(14, {
    title: 'Bot current',
    author: 'dependabot[bot]',
    kind: 'dependency',
  }),
];

function mockDashboard(page: Page, pullRequests: unknown[]) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests,
          issues: [],
        }),
      ),
    }),
  );
}

const quickPill = onHarness(findPill) as unknown as (
  page: Page,
  name: string,
  group?: PillGroup,
) => Locator;
const pill = (page: Page, name: string, group?: PillGroup) =>
  quickPill(page, name, group);
const rows = (page: Page) => page.locator('#pr-rows > .row');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

test.describe('Out of date badge and quick filter', () => {
  test.beforeEach(async ({ page }) => {
    saved = {};
    await page.addInitScript(() => {
      // As tests/server-fixture.ts does: the filters start open.
      localStorage.setItem('forge-board-filters-open', 'yes');
      document.documentElement.setAttribute('data-filters-open', '');
      // The live stream is refused: it errors and never opens.
      window.EventSource = class extends EventTarget {
        readyState = 2;
        onerror: ((e: Event) => void) | null = null;
        constructor() {
          super();
          setTimeout(() => {
            const failure = new Event('error');
            this.dispatchEvent(failure);
            this.onerror?.(failure);
          });
        }
        close() {}
      } as unknown as typeof EventSource;
    });
    await page.route('**/api/v1/settings/filter-state', (route: Route) => {
      if (route.request().method() !== 'PUT')
        return route.fulfill({ json: saved });
      saved = route.request().postDataJSON() as typeof saved;
      return route.fulfill({ status: 204 });
    });
  });

  test('a behind row has no pill, a live Update branch where it can act, and hidden words', async ({
    page,
  }) => {
    await mockDashboard(page, PULLS);
    await page.goto('/pull-requests.html');
    await expect(rows(page)).toHaveCount(4);

    const row = (title: string) => rows(page).filter({ hasText: title });
    await expect(
      row('Alpha behind').getByRole('button', { name: 'Update branch' }),
    ).toBeEnabled();
    await expect(page.locator('#pr-rows .merge-pill.behind')).toHaveCount(0);
  });

  test('a row with no Update button says Behind base in hidden text only', async ({
    page,
  }) => {
    await mockDashboard(page, BOTS);
    await page.goto('/bots.html');
    await expect(rows(page)).toHaveCount(4);
    await expect(page.locator('#pr-rows .merge-pill.behind')).toHaveCount(0);
    const hidden = (title: string) =>
      rows(page)
        .filter({ hasText: title })
        .locator('.status-cell > .sr-only')
        .filter({ hasText: 'Behind base' });
    await expect(hidden('Bot behind without a rebase')).toHaveCount(1);
    await expect(hidden('Bot current')).toHaveCount(0);
  });

  test('the overview filter keeps only behind pull requests, with the count', async ({
    page,
  }) => {
    await mockDashboard(page, PULLS);
    await page.goto('/pull-requests.html');
    await pill(page, 'Out of date').click();

    await expect(pill(page, 'Out of date')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(
      page.locator('.quick-pills[data-group="merge"] [aria-checked="true"]'),
    ).toHaveCount(1);
    await expect(rows(page)).toHaveCount(2);
    await expect(page.locator('#result-count')).toHaveText(
      '2 of 4 pull requests',
    );
    await expect(page.locator('#pr-rows')).toContainText('Alpha behind');
    await expect(page.locator('#pr-rows')).toContainText('Delta draft behind');
    await expect(page.locator('#pr-rows')).not.toContainText('Bravo current');
    await expect(page.locator('#pr-rows')).not.toContainText(
      'Charlie empty behind',
    );

    await pill(page, 'All', 'merge').click();
    await expect(rows(page)).toHaveCount(4);
  });

  test('the bots view filter narrows bot rows the same way', async ({
    page,
  }) => {
    await mockDashboard(page, BOTS);
    await page.goto('/bots.html');
    await pill(page, 'Out of date').click();
    await expect(rows(page)).toHaveCount(3);
    await expect(page.locator('#pr-rows')).not.toContainText('Bot current');
  });

  test('the choice survives a reload', async ({ page }) => {
    await mockDashboard(page, PULLS);
    await page.goto('/pull-requests.html');
    await pill(page, 'Out of date').click();
    await expect.poll(() => saved.pr?.merge).toBe('out-of-date');

    await page.goto('/pull-requests.html');
    await expect(pill(page, 'Out of date')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(rows(page)).toHaveCount(2);
  });

  test('the pill is drawn but disabled when nothing is behind', async ({
    page,
  }) => {
    await mockDashboard(page, [
      makePR(2),
      makePR(3, { empty: true, behind: true }),
    ]);
    await page.goto('/pull-requests.html');
    // Wait for the mocked rows: before them the bar has nothing drawn yet, and
    // a check made then passes for the wrong reason (#7374).
    await expect(rows(page)).toHaveCount(2);
    // A choice that matches nothing stays drawn, disabled, with its reason
    // (#6171); All is still there to go back to.
    await expect(pill(page, 'Out of date')).toHaveAttribute(
      'data-no-match',
      'true',
    );
    await expect(pill(page, 'Out of date')).toHaveAttribute(
      'title',
      'Nothing matches with the other filters',
    );
    await expect(pill(page, 'All', 'merge')).toBeEnabled();
  });

  test('has no axe-core violations in both themes with the badge and the pill active', async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await test.step(scheme, async () => {
        await page.emulateMedia({ colorScheme: scheme });
        await mockDashboard(page, PULLS);
        await page.goto('/pull-requests.html');
        await expect(rows(page)).toHaveCount(4);
        expect(
          (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
            .violations,
        ).toEqual([]);

        await pill(page, 'Out of date').click();
        await expect(rows(page)).toHaveCount(2);
        expect(
          (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
            .violations,
        ).toEqual([]);
        // The choice is saved: put it back so the next theme starts from All.
        await pill(page, 'All', 'merge').click();
        await expect(rows(page)).toHaveCount(4);
      });
    }
  });

  test('has no axe-core violations on the Bots page in both themes with the badge and the pill active', async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await test.step(scheme, async () => {
        await page.emulateMedia({ colorScheme: scheme });
        await mockDashboard(page, BOTS);
        await page.goto('/bots.html');
        await expect(rows(page)).toHaveCount(4);
        expect(
          (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
            .violations,
        ).toEqual([]);

        await pill(page, 'Out of date').click();
        await expect(rows(page)).toHaveCount(3);
        expect(
          (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
            .violations,
        ).toEqual([]);
        // The choice is saved: put it back so the next theme starts from All.
        await pill(page, 'All', 'merge').click();
        await expect(rows(page)).toHaveCount(4);
      });
    }
  });
});
