import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { fullMilestoneIssues } from './milestone-issues-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A pull request row in a milestone shows the chip an Issues row has, on the
// Pull requests and Bots pages, and it opens the same dialog (#7198).

type Counts = { openCount: number; closedCount: number };

function pull(
  number: number,
  title: string,
  author: string,
  inIt: boolean,
  counts?: Counts,
) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://github.com/alrayyes/app/pull/${number}`,
    author,
    ci: 'success',
    kind: author === 'claude' ? 'regular' : 'dependency',
    draft: false,
    labels: [],
    mergeStatus: 'mergeable',
    behind: false,
    ...(inIt && { milestone: { number: 1, title: 'v2.0', ...counts } }),
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
  };
}

async function open(page: Page, path: string, author: string, counts?: Counts) {
  const pulls = [
    pull(1, 'In a milestone', author, true, counts),
    pull(2, 'In none', author, false),
  ];
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(pulls, [])),
    }),
  );
  await page.route('**/api/v1/milestones/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        fullMilestoneIssues({
          repo: 'alrayyes/app',
          milestone: {
            number: 1,
            title: 'v2.0',
            state: 'open',
            dueOn: null,
            url: 'https://github.com/alrayyes/app/milestone/1',
          },
          openCount: 0,
          closedCount: 0,
          complete: true,
          items: [],
          pullRequests: {},
          moreUrl: 'https://github.com/alrayyes/app/milestone/1',
        }),
      ),
    }),
  );
  await page.goto(path);
  await expect(page.locator('#pr-rows .row')).toHaveCount(pulls.length);
}

const row = (page: Page, title: string) =>
  page.locator('#pr-rows .row', { hasText: title });

for (const { name, path, author } of [
  { name: 'Pull requests', path: '/pull-requests.html', author: 'claude' },
  { name: 'Bots', path: '/bots.html', author: 'renovate[bot]' },
]) {
  for (const width of [390, 768, 1280]) {
    test(`${name} at ${width}px: the chip names the milestone and opens its dialog`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page, path, author);

      await expect(row(page, 'In none').locator('.milestone-chip')).toHaveCount(
        0,
      );
      const chip = row(page, 'In a milestone').getByRole('button', {
        name: 'Milestone: v2.0',
      });
      await expect(chip).toBeVisible();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

      await chip.click();
      await expect(page.getByRole('dialog', { name: 'v2.0' })).toBeVisible();
    });
  }
}

// The fill and the count beside it must not change the row's height (#7360).
for (const width of [390, 768, 1280]) {
  test(`Pull requests at ${width}px: the milestone counts leave the row height as it was`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const path = '/pull-requests.html';
    await open(page, path, 'claude');
    const before = (await row(page, 'In a milestone').boundingBox())?.height;

    await open(page, path, 'claude', { openCount: 5, closedCount: 3 });
    const chip = row(page, 'In a milestone').getByRole('button', {
      name: 'Milestone: v2.0, 3 of 8 issues closed',
    });
    await expect(chip).toBeVisible();
    expect((await row(page, 'In a milestone').boundingBox())?.height).toBe(
      before,
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}
