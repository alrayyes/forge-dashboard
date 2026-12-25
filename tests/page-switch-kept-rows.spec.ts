import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Every header and tab link is a full page load, so a page's rows used to wait
// for the first answer. The last snapshot is kept in the tab and drawn on the
// first frame, marked as from before, and the first answer replaces it in place.

function pr(number: number, title = `Pull request ${number}`) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title,
    url: `https://example.com/${number}`,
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
}

// An answer the test holds until it says so, so the page is looked at before
// its first snapshot lands.
function hold() {
  let release: () => void = () => {};
  let reach: () => void = () => {};
  const released = new Promise<void>((r) => {
    release = r;
  });
  const reached = new Promise<void>((r) => {
    reach = r;
  });
  return {
    reached,
    release,
    wait: () => {
      reach();
      return released;
    },
  };
}

type State = { held: ReturnType<typeof hold> | null; rows: unknown[] };

async function mockDashboard(page: Page, state: State) {
  // The real stream would open as soon as the kept rows name a forge and hand
  // the page the server's own, empty, board ahead of this spec's held answer.
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route(
    /\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/,
    async (route: Route) => {
      await state.held?.wait();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fullDashboard(state.rows as never[])),
      });
    },
  );
}

const rows = (page: Page) => page.locator('#pr-rows > .row');
const kept = (page: Page) => page.getByTestId('live-kept');

test('a page seen in this visit draws its rows at once, marked, then the answer replaces them in place', async ({
  page,
}) => {
  const state: State = { held: null, rows: [pr(1), pr(2), pr(3)] };
  await mockDashboard(page, state);
  await page.goto('/pull-requests.html');
  await expect(rows(page)).toHaveCount(3);
  await expect(kept(page)).toHaveCount(0);

  // Away to a page that reads nothing of its own, and back with the answer out.
  await page.goto('/settings.html');
  state.held = hold();
  state.rows = [pr(1), pr(2, 'Pull request 2, renamed'), pr(3)];
  await page.locator('header nav a[href="/pull-requests.html"]').click();
  await state.held.reached;
  await expect(rows(page)).toHaveCount(3);
  await expect(kept(page)).toContainText('may be out of date');
  await expect(page.locator('.list-region[aria-busy=true]')).toHaveCount(0);

  // The row is the same element after the answer, and the list keeps its place.
  await rows(page)
    .nth(0)
    .evaluate((el) => el.setAttribute('data-kept', '1'));
  await rows(page)
    .nth(2)
    .evaluate((el) => el.setAttribute('data-kept', '3'));
  const top = await rows(page).nth(0).boundingBox();
  state.held.release();
  await expect(kept(page)).toHaveCount(0);
  await expect(page.locator('#pr-rows')).toContainText('2, renamed');
  await expect(rows(page).nth(0)).toHaveAttribute('data-kept', '1');
  await expect(rows(page).nth(2)).toHaveAttribute('data-kept', '3');
  expect(await rows(page).nth(0).boundingBox()).toEqual(top);

  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
});

test('a page not seen in this visit still waits for its first answer', async ({
  page,
}) => {
  const state: State = { held: hold(), rows: [pr(1)] };
  await mockDashboard(page, state);
  await page.goto('/pull-requests.html');
  await state.held?.reached;
  await expect(rows(page)).toHaveCount(0);
  await expect(kept(page)).toHaveCount(0);
  state.held?.release();
  await expect(rows(page)).toHaveCount(1);
});

test('signing out forgets the kept rows', async ({ page }) => {
  const state: State = { held: null, rows: [pr(1)] };
  await mockDashboard(page, state);
  await page.goto('/pull-requests.html');
  await expect(rows(page)).toHaveCount(1);
  await page.click('#account-button');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(/\/login\.html/);
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem('forge-dashboard.kept-snapshot'),
    ),
  ).toBeNull();
});
