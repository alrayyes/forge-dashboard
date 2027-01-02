import { beforeEach, vi } from 'vitest';
import {
  allowedActionsFixture,
  allowedActionsFor,
  installAllowedActionsStandIn,
  outputFor,
  statusFor,
} from '../../../../tests/allowed-actions-stand-in';
import capabilities from '../../../../tests/generated/forge-capabilities.json';
import navTable from '../../../../tests/generated/nav-counts.json';
import '../../style.css';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved from tests/behind-chip.spec.ts (#9344): the page only reads what a stand-in
// server answers, so the harness mounts it without the built app.

// As tests/fixtures.ts does for every page: the fields a mocked pull request
// leaves out, `allowedActions` among them, come from the server's table.
beforeEach(() =>
  installAllowedActionsStandIn(allowedActionsFixture, outputFor),
);

const forgeHealth = (forge: keyof typeof capabilities.forges) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

// The "N behind the base branch" chip on the Bots page (#4624). It is not the
// Out of date pill reworded: Out of date lists every behind pull request, any
// CI, and the chip counts and lists only the green ones (greenBehindBase,
// internal/api/nav_counts.go). The menu pills use a different fact, behindBase.

const bump = (number: number, overrides: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title: `Bump package-${number} from 1.0.0 to 1.0.1`,
  url: `https://example.com/${number}`,
  author: 'dependabot[bot]',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date(Date.now() - number * 1000).toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'dependency',
  ...overrides,
});

const SNAPSHOT = [
  bump(1, { behind: true }),
  bump(2, { behind: true }),
  bump(3, { behind: true, ci: 'failure' }),
  bump(4),
];

// The server sends each pull request's own greenBehindBase, the chip's rule. The
// generated nav-counts table is that rule here, so the mock reads the fact from
// it instead of repeating the conditions (#4990). tests/nav-counts-helper.ts
// imports Playwright, which can't load here.
const factsFor = (pr: ReturnType<typeof bump>) => {
  const row = navTable.pullRequests.find(
    (r) =>
      r.kind === pr.kind &&
      r.ci === pr.ci &&
      r.draft === Boolean(pr.draft) &&
      !r.hidden &&
      r.behindBase === Boolean(pr.behind) &&
      !r.empty &&
      !r.conflicting,
  );
  if (!row) throw new Error(`no nav-counts row for ${pr.number}`);
  return {
    greenBehindBase: row.greenBehind === 1,
    navBehind: row.navBehind === 1,
    navConflict: row.navConflict === 1,
  };
};

const withFact = (pullRequests: ReturnType<typeof bump>[]) =>
  pullRequests.map((p) => ({
    ...p,
    behindBase: p.behind,
    ...factsFor(p),
    // The rest the server works out for a pull request, from its own table.
    allowedActions: allowedActionsFor(p),
    status: statusFor(p),
    outOfDate: outputFor(allowedActionsFixture, p).outOfDate,
  }));

function mockDashboard(page: Page, pullRequests: ReturnType<typeof bump>[]) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard([]),
        forges: [forgeHealth('github')],
        pullRequests: fullDashboard(withFact(pullRequests)).pullRequests,
      }),
    }),
  );
}

const SHEET = 'dialog#filter-sheet';
// The bar's group, or on a phone the open Filters sheet's.
const chip = (page: Page, scope = '.filter-bar') =>
  page
    .locator(scope)
    .getByRole('radio', { name: /^Behind the base branch \d+$/ });
const rows = (page: Page) => page.locator('#pr-rows > .row');
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

test.describe('the behind chip (#4624)', () => {
  test.beforeEach(async () => {
    // The live stream never connects.
    vi.stubGlobal(
      'EventSource',
      class {
        readyState = 0;
        addEventListener() {}
        removeEventListener() {}
        close() {}
      },
    );
  });

  test('counts the green behind bot pull requests, filters to them, and clears', async ({
    page,
  }) => {
    await mockDashboard(page, SNAPSHOT);
    await page.goto('/bots.html');
    await expect(rows(page)).toHaveCount(4);

    await expect(chip(page)).toHaveText('Behind the base branch 2');
    await expect(chip(page)).toHaveAttribute('aria-checked', 'false');

    await chip(page).click();
    await expect(chip(page)).toHaveAttribute('aria-checked', 'true');
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).filter({ hasText: 'package-3' })).toHaveCount(0);

    await chip(page).click();
    await expect(chip(page)).toHaveAttribute('aria-checked', 'false');
    await expect(rows(page)).toHaveCount(4);
  });

  test("the chip's number is the green bot pull requests behind their base", async ({
    page,
  }) => {
    await mockDashboard(page, SNAPSHOT);
    await page.goto('/bots.html');
    const expected = String(
      withFact(SNAPSHOT).filter(
        (p) => (p as { greenBehindBase: boolean }).greenBehindBase,
      ).length,
    );
    expect(expected).toBe('2');
    await expect(chip(page)).toHaveText(`Behind the base branch ${expected}`);
  });

  test('a draft is not counted, even with Show drafts on', async ({ page }) => {
    await mockDashboard(page, [
      ...SNAPSHOT,
      bump(5, { behind: true, draft: true }),
    ]);
    await page.goto('/bots.html');
    await page.locator('#show-drafts-toggle').click();
    await expect(rows(page)).toHaveCount(5);
    await expect(chip(page)).toHaveText('Behind the base branch 2');
  });

  test('the Out of date pill still lists every behind pull request', async ({
    page,
  }) => {
    await mockDashboard(page, SNAPSHOT);
    await page.goto('/bots.html');
    await page.getByRole('radio', { name: /^Out of date/ }).click();
    await expect(rows(page)).toHaveCount(3);
  });

  test('the chip and Out of date are one choice: pressing one lets go of the other', async ({
    page,
  }) => {
    await mockDashboard(page, SNAPSHOT);
    await page.goto('/bots.html');
    await chip(page).click();
    await expect(rows(page)).toHaveCount(2);

    const outOfDate = page.getByRole('radio', { name: /^Out of date/ });
    await outOfDate.click();
    await expect(outOfDate).toHaveAttribute('aria-checked', 'true');
    await expect(chip(page)).toHaveAttribute('aria-checked', 'false');
    await expect(rows(page)).toHaveCount(3);
  });

  test('the chip is disabled when no green bot pull request is behind', async ({
    page,
  }) => {
    await mockDashboard(page, [
      bump(1),
      bump(2, { behind: true, ci: 'failure' }),
    ]);
    await page.goto('/bots.html');
    await expect(rows(page)).toHaveCount(2);
    await expect(chip(page)).toHaveText('Behind the base branch 0');
    await expect(chip(page)).toHaveAttribute('data-no-match', 'true');
  });

  for (const scheme of ['light', 'dark'] as const)
    for (const width of [320, 390, 1280])
      test(`axe is clean and nothing overflows with the chip pressed, ${scheme} at ${width}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: scheme });
        await mockDashboard(page, SNAPSHOT);
        await page.goto('/bots.html');
        await expect(rows(page)).toHaveCount(4);
        // Below 760px the filter bar's pills live in the Filters sheet.
        const scope = width > 760 ? '.filter-bar' : SHEET;
        if (width <= 760)
          await page.getByRole('button', { name: /^Filters/ }).click();
        await chip(page, scope).click();
        await expect(chip(page, scope)).toHaveAttribute('aria-checked', 'true');
        await expect(chip(page, scope)).toBeVisible();
        expect(
          (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
            .violations,
        ).toEqual([]);
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      });

  test('in forced colours the pressed chip keeps the shared 3px system border', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await mockDashboard(page, SNAPSHOT);
    await page.goto('/bots.html');
    await chip(page).click();
    await expect(chip(page)).toHaveAttribute('aria-checked', 'true');
    await expect(chip(page)).toHaveCSS('border-top-width', '3px');
  });

  test('at 400% text in the phone sheet the chip stays inside the screen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await mockDashboard(page, SNAPSHOT);
    await page.goto('/bots.html');
    await page.getByRole('button', { name: /^Filters/ }).click();
    await page.addStyleTag({ content: 'html { font-size: 400% }' });
    const box = await chip(page, SHEET).boundingBox();
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(321);
  });
});
