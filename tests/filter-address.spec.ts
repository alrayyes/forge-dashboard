import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { installFakeStream, pushStream } from './fake-stream-helper';
import { pickedLabels, pickedValues, pickOnly } from './label-filter-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #6196: a list page's address sets its filters for that visit and never writes
// them over the saved ones. Which names and values are read is unit tested
// (web/src/lib/filters-address.test.ts). This is the wiring only a page on the
// real server shows: the rows, the controls, and what gets saved.

function pr(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    kind: 'regular',
    behind: false,
    mergeStatus: 'mergeable',
    ...overrides,
  };
}

const PRS = [
  pr(1),
  pr(2, {
    repo: 'acme/infra',
    ci: 'failure',
    author: 'dana',
    labels: [{ name: 'bug', color: 'd73a4a' }],
  }),
  pr(3, { ci: 'failure' }),
];

// With `pending`, reads answer as a server whose first refresh has not ended
// does, nothing listed and `firstRefreshDone` false, until the returned
// function ends it.
async function open(page: Page, url: string, pending = false) {
  let done = !pending;
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) => {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          ...fullDashboard(done ? PRS : []),
          firstRefreshDone: done,
        }),
      ),
    });
  });
  await page.goto(url);
  return () => {
    done = true;
  };
}

const rows = (page: Page) => page.locator('#pr-rows > .row');

async function savedOnServer(page: Page) {
  const res = await page.request.get('/api/v1/settings/filter-state');
  return await res.json();
}

test.beforeEach(async ({ page }) => {
  // A saved pick the address must neither show nor overwrite.
  await open(page, '/pull-requests.html');
  await expect(rows(page)).toHaveCount(3);
  await pickOnly(page, 'author', 'github:claude');
  await expect(rows(page)).toHaveCount(2);
  await expect
    .poll(async () => (await savedOnServer(page)).shared?.author)
    .toBe('github:claude');
});

for (const width of [390, 1280]) {
  test(`the address's filters apply and are not saved, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    const saved = await savedOnServer(page);
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'PUT' && request.url().includes('/filter-state'))
        writes.push(request.url());
    });

    await open(
      page,
      '/pull-requests.html?ci=failing&unknown=1&merge=bogus&forge=bogus',
    );

    // Both failing ones, the saved author pick aside.
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).filter({ hasText: 'Pull request 2' })).toHaveCount(
      1,
    );
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);

    expect(writes).toEqual([]);
    expect(await savedOnServer(page)).toEqual(saved);
    await open(page, '/pull-requests.html');
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).filter({ hasText: 'Pull request 2' })).toHaveCount(
      0,
    );
  });
}

test('a filter changed on the page is saved, the rest stay as saved', async ({
  page,
}) => {
  await open(page, '/pull-requests.html?ci=failing');
  await expect(rows(page)).toHaveCount(2);

  await pickOnly(page, 'repo', 'github:acme/infra');
  await expect(rows(page)).toHaveCount(1);

  await expect
    .poll(async () => (await savedOnServer(page)).shared?.repo)
    .toBe('github:acme/infra');
  const saved = await savedOnServer(page);
  expect(saved.shared.author).toBe('github:claude');
  expect(saved.pr?.ci).toBeUndefined();
});

// The empty snapshot a restarting server sends first offers no repo, author,
// label or age, which must not read as the address naming unknown ones.
test('the address filters outlast the first refresh', async ({ page }) => {
  // Without the last visit's rows, so the empty answer is the first one seen.
  await page.evaluate(() => sessionStorage.clear());
  await installFakeStream(page);
  const endFirstRefresh = await open(
    page,
    '/pull-requests.html?repo=github:acme/infra&author=github:dana&label=bug&created=10080',
    true,
  );
  await expect(page.getByText('Loading your pull requests…')).toBeVisible();
  endFirstRefresh();
  await pushStream(page, dashboardBody(fullDashboard(PRS)));

  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText('Pull request 2');
  await expect
    .poll(() => pickedValues(page, 'repo'))
    .toEqual(['github:acme/infra']);
  await expect
    .poll(() => pickedValues(page, 'author'))
    .toEqual(['github:dana']);
  expect(await pickedLabels(page)).toEqual(['bug']);
  await expect(page.locator('select[data-col="created"]').first()).toHaveValue(
    '10080',
  );
  expect((await savedOnServer(page)).shared.author).toBe('github:claude');
});
