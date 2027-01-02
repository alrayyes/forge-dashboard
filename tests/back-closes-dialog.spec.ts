import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { body as releasesBody } from '../web/src/lib/data/releases-fixture';
import { pullRequestDetailsBody } from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #6181: Back closes the open dialog and stays on the page. Chromium has
// CloseWatcher, which does that natively, so it is taken away here to run what
// a browser without it runs.

const pr = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'Pull request 42',
  url: 'https://example.com/42',
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
};

const dialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Pull request details/ });
const open = (page: Page) =>
  page.getByRole('button', { name: /^#42 / }).click();
const entries = (page: Page) => page.evaluate(() => history.length);
const onEntry = (page: Page) =>
  page.evaluate(() => Boolean(history.state?.backClosesDialog));

async function visit(page: Page, closeWatcher = false) {
  if (!closeWatcher) {
    await page.addInitScript(() => {
      delete (window as { CloseWatcher?: unknown }).CloseWatcher;
    });
  }
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      // A second repository and author, so the page offers filters.
      json: fullDashboard([
        pr,
        { ...pr, number: 43, repo: 'alrayyes/other', author: 'claude' },
      ]),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route) =>
    route.fulfill({
      json: pullRequestDetailsBody({
        description: {
          text: 'The description.',
          format: 'markdown',
          truncated: false,
          edited: false,
          reactions: {
            thumbsUp: { count: 0, logins: [] },
            thumbsDown: { count: 0, logins: [] },
          },
        },
        comments: [],
        commentCount: 0,
        commentsTruncated: false,
        releaseNotes: null,
      }),
    }),
  );
  // Reached through the app, so there is a page to go back to.
  await page.goto('/issues.html');
  await page.locator('a[href^="/pull-requests"]:visible').first().click();
  await expect(page.getByRole('button', { name: /^#42 / })).toBeVisible();
}

for (const width of [390, 768, 1280]) {
  test(`at ${width}px Back closes the dialog and stays, and the next Back leaves`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await visit(page);
    await open(page);
    await expect(dialog(page)).toBeVisible();
    await expect.poll(() => onEntry(page)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);

    await page.goBack();
    await expect(dialog(page)).toBeHidden();
    await expect(page).toHaveURL(/pull-requests/);

    await page.goBack();
    await expect(page).toHaveURL(/issues/);
  });
}

test('closing with Escape removes the entry, and the router still works', async ({
  page,
}) => {
  await visit(page);
  await open(page);
  await expect.poll(() => onEntry(page)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect.poll(() => onEntry(page)).toBe(false);

  await page.goBack();
  await expect(page).toHaveURL(/issues/);
  await page.goForward();
  await expect(page).toHaveURL(/pull-requests/);
  await expect(page.getByRole('button', { name: /^#42 / })).toBeVisible();
});

test('on a phone Back closes the Filters sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await visit(page);
  await page.getByRole('button', { name: /^Filters/ }).click();
  const sheet = page.locator('dialog#filter-sheet');
  await expect(sheet).toBeVisible();
  await expect.poll(() => onEntry(page)).toBe(true);
  await page.goBack();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/pull-requests/);
});

// The Releases page loaded on its own: its listeners are set up with the page,
// which is where the order against this one matters.
async function visitPublished(page: Page, query: string, closeWatcher = false) {
  await page.setViewportSize({ width: 390, height: 800 });
  await visit(page, closeWatcher);
  await page.route('**/api/v1/releases?*', (route) =>
    route.fulfill({ json: releasesBody() }),
  );
  await page.goto(`/releases.html${query}#published`);
}
const sheetOf = (page: Page) => page.locator('dialog#filter-sheet');
const filters = (page: Page) => page.getByRole('button', { name: /^Filters/ });
const stable = (page: Page) =>
  sheetOf(page).getByRole('radio', { name: /^Stable/ });
// The address, the count on the button and the pill all hold the pick.
async function kept(page: Page, address: RegExp, count: number) {
  await expect(page).toHaveURL(address);
  await expect(filters(page)).toHaveAccessibleName(`Filters (${count})`);
  await filters(page).click();
  await expect(stable(page)).toBeChecked();
}

const picks = [
  {
    query: '?q=a',
    address: /\/releases\.html\?status=published&q=a#published$/,
    count: 2,
  },
  {
    query: '?status=prerelease',
    address: /\/releases\.html\?status=published#published$/,
    count: 1,
  },
];

for (const closeWatcher of [false, true]) {
  const browser = closeWatcher ? 'with' : 'without';
  for (const { query, address, count } of picks) {
    test(`${browser} CloseWatcher, Escape keeps a pick made from ${query}`, async ({
      page,
    }) => {
      await visitPublished(page, query, closeWatcher);
      await filters(page).click();
      await stable(page).click();
      await expect(page).toHaveURL(address);
      await page.keyboard.press('Escape');
      await expect(sheetOf(page)).toBeHidden();
      await expect.poll(() => onEntry(page)).toBe(false);
      await kept(page, address, count);
    });
  }

  test(`${browser} CloseWatcher, closing the sheet keeps Clear filters`, async ({
    page,
  }) => {
    await visitPublished(page, '?q=a', closeWatcher);
    await filters(page).click();
    await sheetOf(page)
      .getByRole('button', { name: /^Clear/ })
      .click();
    const cleared = /\/releases\.html#published$/;
    await expect(page).toHaveURL(cleared);
    // Clear filters may close the sheet by itself.
    if (await sheetOf(page).isVisible()) await page.keyboard.press('Escape');
    await expect(sheetOf(page)).toBeHidden();
    await expect.poll(() => onEntry(page)).toBe(false);
    await expect(page).toHaveURL(cleared);
    await expect(filters(page)).toHaveAccessibleName('Filters');
    await expect(page.getByRole('searchbox')).toHaveValue('');
  });
}

// Playwright's Back is a history move, which CloseWatcher does not hear.
for (const { query, address, count } of picks) {
  test(`Back closes the sheet and keeps a pick made from ${query}`, async ({
    page,
  }) => {
    await visitPublished(page, query);
    await filters(page).click();
    await stable(page).click();
    await expect(page).toHaveURL(address);
    const before = await entries(page);
    await page.goBack();
    await expect(sheetOf(page)).toBeHidden();
    await expect.poll(() => onEntry(page)).toBe(false);
    expect(await entries(page)).toBe(before);
    await kept(page, address, count);
    // Nothing was pushed: the Back after the sheet's own leaves the page.
    await page.keyboard.press('Escape');
    await expect.poll(() => onEntry(page)).toBe(false);
    await page.goBack();
    await expect(page).toHaveURL(/pull-requests/);
  });
}

test('with CloseWatcher the history is left alone', async ({ page }) => {
  await visit(page, true);
  const before = await entries(page);
  await open(page);
  await expect(dialog(page)).toBeVisible();
  expect(await entries(page)).toBe(before);
  expect(await onEntry(page)).toBe(false);
});
