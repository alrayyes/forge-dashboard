import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { hitAreaAround, PILL_HIT_AREA } from './pill-hit-area-helper';
import { type PillGroup, quickPill } from './quick-pills-helper';
import { test } from './server-fixture';

// #1455: filter pull requests by CI passing and running (quick pills next to
// Failing CI) and by whether auto-merge is on (a segment that combines with a
// pill). A pull request whose forge doesn't report auto-merge is in neither On
// nor Off.
// https://github.com/alrayyes/forge-dashboard/issues/1455

function pr(
  number: number,
  title: string,
  ci: string,
  autoMergeEnabled?: boolean,
  overrides: Record<string, unknown> = {},
) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci,
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
    ...(autoMergeEnabled === undefined ? {} : { autoMergeEnabled }),
    ...overrides,
  };
}

// passing, auto-merge off / passing, on / running, off / failing, unknown.
const PRS = [
  pr(1, 'Passing off', 'success', false),
  pr(2, 'Passing on', 'success', true),
  pr(3, 'Running off', 'pending', false),
  pr(4, 'Failing unknown', 'failure'),
];

let current: unknown[] = PRS;

async function serve(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: current,
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
}

async function open(page: Page, prs: unknown[] = PRS) {
  current = prs;
  await serve(page);
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(prs.length);
}

const pill = (page: Page, name: string, group?: PillGroup) =>
  quickPill(page, name, group);
const am = (page: Page, value: 'any' | 'on' | 'off') =>
  page.locator(`.filter-bar > .am-group [data-am="${value}"]`);
const titles = (page: Page) => page.locator('#pr-rows > .row .title-text');

test.describe('CI pills and the auto-merge filter (#1455)', () => {
  test('Passing CI and Running CI keep only the pull requests in that CI state', async ({
    page,
  }) => {
    await open(page);

    await pill(page, 'Passing').click();
    await expect(titles(page)).toHaveCount(2);
    await expect(page.locator('#pr-rows')).not.toContainText('Running off');

    await pill(page, 'Running').click();
    await expect(titles(page)).toHaveCount(1);
    await expect(titles(page).first()).toContainText('Running off');
    await expect(pill(page, 'Passing')).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  test('Auto-merge On and Off keep only what the forge says; an unknown one is in neither', async ({
    page,
  }) => {
    await open(page);

    await am(page, 'on').click();
    await expect(titles(page)).toHaveCount(1);
    await expect(titles(page).first()).toContainText('Passing on');

    await am(page, 'off').click();
    await expect(titles(page)).toHaveCount(2);
    await expect(page.locator('#pr-rows')).not.toContainText('Failing unknown');
    await expect(am(page, 'off')).toHaveAttribute('aria-checked', 'true');

    await am(page, 'any').click();
    await expect(titles(page)).toHaveCount(4);
  });

  test('a CI pill and Auto-merge Off combine', async ({ page }) => {
    await open(page);

    await pill(page, 'Passing').click();
    await am(page, 'off').click();

    await expect(titles(page)).toHaveCount(1);
    await expect(titles(page).first()).toContainText('Passing off');
    await expect(pill(page, 'Passing')).toHaveAttribute('aria-checked', 'true');
  });

  test('a pill or an option nothing matches is drawn disabled (#6171)', async ({
    page,
  }) => {
    await open(page, [
      pr(1, 'Passing on', 'success', true),
      pr(2, 'Running off', 'pending', false),
    ]);

    await expect(pill(page, 'Passing')).toBeEnabled();
    await expect(pill(page, 'Running')).toBeEnabled();
    await expect(pill(page, 'Failing')).toHaveAttribute(
      'data-no-match',
      'true',
    );
    await expect(am(page, 'on')).toBeEnabled();
    await expect(am(page, 'off')).toBeEnabled();

    // Every row is passing and armed: nothing is left for Off.
    current = [
      pr(3, 'Armed', 'success', true),
      pr(4, 'Also armed', 'success', true),
    ];
    await page.reload();
    await expect(am(page, 'on')).toBeEnabled();
    await expect(am(page, 'off')).toHaveAttribute('data-no-match', 'true');
    await expect(am(page, 'off')).toHaveAttribute(
      'title',
      'Nothing matches with the other filters',
    );
    await expect(pill(page, 'Passing')).toBeEnabled();
  });

  test('the choice survives a reload, stays offered when nothing matches it, and Clear filters resets it', async ({
    page,
  }) => {
    await open(page);
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() !== 'GET',
    );
    await am(page, 'on').click();
    await saved;

    current = [pr(1, 'Only off', 'success', false)];
    await page.reload();

    // Nothing is on any more, but the active choice stays so it can be cleared.
    await expect(am(page, 'on')).toHaveAttribute('aria-checked', 'true');
    await expect(titles(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'Clear filters' }).click();
    // The one row is off, so Off is shown in place of Any (#8585).
    await expect(am(page, 'off')).toHaveAttribute('aria-checked', 'true');
    await expect(am(page, 'any')).toBeHidden();
    await expect(titles(page)).toHaveCount(1);
  });

  test('on a 360px phone the segment and the pill groups are in the Filters sheet (#3734)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page);

    await expect(pill(page, 'Passing')).toBeHidden();
    await expect(page.locator('.filter-bar > .am-group')).toBeHidden();

    await page.getByRole('button', { name: /^Filters/ }).click();
    const sheet = page.locator('dialog#filter-sheet');
    await sheet.locator('.am-group [data-am="off"]').click();

    await page.keyboard.press('Escape');
    await expect(titles(page)).toHaveCount(2);
  });

  test('on a 360px phone the sheet disables On and Off when nothing matches, and its buttons are 44px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page);
    await page.getByRole('button', { name: /^Filters/ }).click();
    const sheet = page.locator('dialog#filter-sheet');

    // The pills are the shared 32px pill, as in the other groups, with the
    // 44px target around them (#1753).
    for (const value of ['any', 'on', 'off']) {
      const choice = sheet.locator(`.am-group [data-am="${value}"]`);
      const box = await choice.boundingBox();
      expect(box?.height).toBe(32);
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(await hitAreaAround(choice)).toEqual(PILL_HIT_AREA);
    }

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);

    await page.keyboard.press('Escape');
    current = [pr(1, 'Unknown', 'success'), pr(2, 'Unknown', 'success')];
    await page.reload();
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect(sheet.locator('.am-group [data-am="on"]')).toHaveAttribute(
      'data-no-match',
      'true',
    );
    await expect(sheet.locator('.am-group [data-am="off"]')).toHaveAttribute(
      'data-no-match',
      'true',
    );
    await expect(sheet.locator('.am-group [data-am="any"]')).toBeEnabled();
  });

  test('a saved choice that is not on or off reads as Any', async ({
    page,
  }) => {
    await open(page);
    const saved = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() !== 'GET',
    );
    await am(page, 'on').click();
    await saved;
    await page.evaluate(async () => {
      const got = await (
        await fetch('/api/v1/settings/filter-state', {
          headers: { Accept: 'application/json' },
        })
      ).json();
      got.pr.autoMerge = 'bogus';
      document.cookie = 'forge-board-filters=; Max-Age=0; path=/';
      await fetch('/api/v1/settings/filter-state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(got),
      });
    });
    // The saved value arrives after the first paint, so wait for it and a
    // frame to apply it before asserting that nothing shows.
    const restored = page.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/settings/filter-state') &&
        r.request().method() === 'GET',
    );
    await page.reload();
    await restored;
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done(null))),
    );

    await expect(am(page, 'any')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByText('Auto-merge bogus')).toHaveCount(0);
    await expect(titles(page)).toHaveCount(PRS.length);
  });

  test('has no axe-core violations in both themes, with a CI pill and the segment active', async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await test.step(scheme, async () => {
        await page.emulateMedia({ colorScheme: scheme });
        await open(page);
        await pill(page, 'Passing').click();
        await am(page, 'off').click();
        await expect(titles(page)).toHaveCount(1);

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);

        // The choice is saved: put it back so the next theme starts clean.
        await pill(page, 'All', 'ci').click();
        await am(page, 'any').click();
        await expect(titles(page)).toHaveCount(PRS.length);
      });
    }
  });
});
