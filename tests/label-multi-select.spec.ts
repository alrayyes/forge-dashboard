import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import {
  labelButton,
  labelPanel,
  pickedLabels,
  toggleLabels,
} from './label-filter-helper';
import { test } from './server-fixture';

// The Label filter takes several labels at once and shows what carries any of
// them. It is a button that opens a group of checkboxes, so it works by
// keyboard and screen reader, and in the Filters sheet on a phone. A label
// saved before there was a list is a list of one.
//
// Research the control and the "any, not all" wording are built on:
//   https://adrianroselli.com/2022/05/under-engineered-multi-selects.html
//   https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/
//   https://design-system.service.gov.uk/components/checkboxes/
//   https://primer.style/components/action-list (multi-select)
// https://github.com/alrayyes/forge-dashboard/issues/2085

const NOW = new Date().toISOString();

function pr(
  number: number,
  author: string,
  ...labels: string[]
): Record<string, unknown> {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author,
    draft: false,
    ci: 'success',
    labels: labels.map((name) => ({ name, color: 'ededed' })),
    createdAt: NOW,
    updatedAt: NOW,
    mergeStatus: 'mergeable',
  };
}

// 1 alice bug, 2 bob security, 3 alice docs, 4 bob bug and docs.
const PRS = [
  pr(1, 'alice', 'bug'),
  pr(2, 'bob', 'security'),
  pr(3, 'alice', 'docs'),
  pr(4, 'bob', 'bug', 'docs'),
];

function issue(number: number, ...labels: string[]) {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'ryan',
    labels: labels.map((name) => ({ name, color: 'ededed' })),
    createdAt: NOW,
    updatedAt: NOW,
  };
}
const ISSUES = [issue(1, 'bug'), issue(2, 'question'), issue(3, 'enhancement')];

async function mock(page: Page, prs: Record<string, unknown>[] = PRS) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: NOW,
          forges: [forgeHealth('github')],
          pullRequests: prs,
          issues: ISSUES,
          openIssueCount: ISSUES.length,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
}

async function open(
  page: Page,
  url = '/pull-requests.html',
  prs: Record<string, unknown>[] = PRS,
) {
  await mock(page, prs);
  await page.goto(url);
  await expect(
    page.locator('#pr-rows, #issue-rows, .filter-bar').first(),
  ).toBeVisible();
}

const prRows = (page: Page) => page.locator('#pr-rows > .row');

async function seedCookie(
  page: Page,
  baseURL: string | undefined,
  label: string,
) {
  await page.context().addCookies([
    {
      name: 'forge-board-filters',
      value: encodeURIComponent(JSON.stringify({ shared: { label } })),
      url: baseURL ?? 'http://localhost:8080',
    },
  ]);
}

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

// Ticking, clearing, what is saved, what the other filters offer and the
// announcement are component tests: web/src/lib/page/label-multi-select.component.ts.
// What stays here needs the real page: a reload, axe in both schemes, the open
// group inside the window and the Filters sheet on a phone.
test.describe('Label filter: saved picks', () => {
  test('a pick survives a reload', async ({ page }) => {
    await open(page);
    await toggleLabels(page, 'bug', 'docs');
    await page.reload();

    await expect(prRows(page)).toHaveCount(3);
    expect(await pickedLabels(page)).toEqual(['bug', 'docs']);
  });
});

test.describe('Label filter: keyboard and screen reader', () => {
  test('has no axe violations open with two ticked, in light and dark', async ({
    page,
  }) => {
    await open(page);
    await labelButton(page).click();
    await labelPanel(page).getByRole('checkbox', { name: 'bug' }).check();
    await labelPanel(page).getByRole('checkbox', { name: 'docs' }).check();
    await axe(page);

    await page.emulateMedia({ colorScheme: 'dark' });
    await axe(page);
  });
});

test.describe('Label filter: the open group stays inside the window', () => {
  // The button can be the last control on its row, so a group opening to the
  // right of it would run off the window and cut its text.
  for (const width of [1024, 1280, 1440, 1920]) {
    for (const url of [
      '/pull-requests.html',
      '/issues.html',
      '/insights.html',
    ]) {
      test(`${url} at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await open(page, url);
        await expect(labelButton(page)).toBeVisible();
        await labelButton(page).click();
        await expect(labelPanel(page)).toBeVisible();

        const box = await labelPanel(page).boundingBox();
        expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
        // Its own text isn't cut off either.
        const clipped = await labelPanel(page).evaluate(
          (el) => el.scrollWidth > el.clientWidth,
        );
        expect(clipped).toBe(false);
      });
    }
  }
});

test.describe('Label filter: on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  const sheet = (page: Page) => page.locator('#filter-sheet');

  test('lives in the Filters sheet, with 44px targets, and Escape closes the choices before the sheet', async ({
    page,
  }) => {
    await open(page);
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect(sheet(page)).toBeVisible();

    await labelButton(page).click();
    const box = await labelPanel(page)
      .locator('.label-filter-option')
      .first()
      .boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    // One choice per line, not side by side.
    const second = await labelPanel(page)
      .locator('.label-filter-option')
      .nth(1)
      .boundingBox();
    expect(second?.y ?? 0).toBeGreaterThanOrEqual(
      (box?.y ?? 0) + (box?.height ?? 0) - 1,
    );
    await labelPanel(page).getByRole('checkbox', { name: 'bug' }).check();
    await labelPanel(page).getByRole('checkbox', { name: 'docs' }).check();
    await expect(
      sheet(page).getByRole('button', { name: 'Show 3 results' }),
    ).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(labelPanel(page)).toBeHidden();
    await expect(sheet(page)).toBeVisible();
    await expect(labelButton(page)).toBeFocused();

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('each ticked label is a chip with its own remove button', async ({
    page,
    baseURL,
  }) => {
    await seedCookie(page, baseURL, 'bug\ndocs');
    await open(page);

    const chips = page.locator('#active-filters .filter-chip');
    await expect(chips).toHaveCount(2);
    await expect(
      page.getByRole('button', { name: 'Remove filter: Label bug' }),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Remove filter: Label bug' })
      .click();

    await expect(chips).toHaveCount(1);
    await expect(prRows(page)).toHaveCount(2);
    await page.getByRole('button', { name: /^Filters/ }).click();
    await expect(labelButton(page)).toHaveText('docs');
  });

  test('has no axe violations with the choices open in the sheet, light and dark', async ({
    page,
  }) => {
    await open(page);
    await page.getByRole('button', { name: /^Filters/ }).click();
    await labelButton(page).click();
    await labelPanel(page).getByRole('checkbox', { name: 'bug' }).check();
    await axe(page);

    await page.emulateMedia({ colorScheme: 'dark' });
    await axe(page);
  });
});
