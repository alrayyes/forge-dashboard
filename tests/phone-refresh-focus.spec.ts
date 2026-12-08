import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { installFakeStream, pushStream } from './fake-stream-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #6127: on a phone, a live update that takes away the control holding focus
// must not put the cursor in the title search box, which opens its suggestion
// list over the page. A control only goes when the rows change under it, so
// only a page can show it.

function pr(number: number, repo: string) {
  return {
    forge: 'github',
    repo,
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    allowedActions: [{ action: 'merge' }, { action: 'close' }],
    behind: false,
    kind: 'regular',
  };
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const before = () =>
  fullDashboard([pr(1, 'alrayyes/one'), pr(2, 'alrayyes/two')]);
// One title no longer matches, so there is one row left and nothing to sort.
const after = () =>
  fullDashboard([
    pr(1, 'alrayyes/one'),
    { ...pr(2, 'alrayyes/two'), title: 'Renamed' },
  ]);

// Searches the list, then leaves focus on the sort box. What the server
// answers can be swapped afterwards through the returned function.
async function openOnSort(page: Page) {
  let body = before();
  await installFakeStream(page);
  await page.route(/\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    }),
  );
  await page.goto('/pull-requests.html');
  await page.locator('#title-filter').fill('Pull request');
  const sort = page.locator('#pr-sort-select');
  await sort.focus();
  await expect(sort).toBeFocused();
  return (next: ReturnType<typeof before>) => {
    body = next;
  };
}

// The suggestion list only opens over a focused box.
async function expectSearchLeftAlone(page: Page) {
  await expect(page.locator('#title-filter')).toBeVisible();
  await expect(page.locator('#title-filter')).not.toBeFocused();
}

async function expectFiltersButtonFocused(page: Page) {
  await expect(page.locator('#pr-sort-select')).toBeHidden();
  await expectSearchLeftAlone(page);
  await expect(page.getByRole('button', { name: /^Filters/ })).toBeFocused();
}

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('a control a live update takes away does not hand focus to the search box', async ({
  page,
}) => {
  await openOnSort(page);

  await pushStream(page, after());

  await expectFiltersButtonFocused(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});

test('Refresh now does not hand focus to the search box', async ({ page }) => {
  const serve = await openOnSort(page);
  serve(after());

  // Clicked from script, so focus is still on the sort box when it goes.
  await page
    .locator('#force-refresh-button')
    .evaluate((el) => (el as HTMLElement).click());

  await expectFiltersButtonFocused(page);
});

test('a reload does not focus the search box', async ({ page }) => {
  await openOnSort(page);

  await page.reload();

  await expect(page.locator('#pr-rows .row')).toHaveCount(2);
  await expectSearchLeftAlone(page);
});

test('returning to the tab does not focus the search box', async ({ page }) => {
  await openOnSort(page);
  const setVisibility = (state: 'hidden' | 'visible') =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => value,
      });
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        get: () => value === 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);

  await setVisibility('hidden');
  await pushStream(page, after());
  await setVisibility('visible');

  await expectFiltersButtonFocused(page);
});
