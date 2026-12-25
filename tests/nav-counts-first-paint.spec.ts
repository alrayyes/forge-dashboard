import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Every header and tab link is a full page load, so the counts start empty on
// each page. The last known ones are kept in the tab and drawn at once, and the
// first answer replaces them: the pills never blank between pages.

function makePR(number: number) {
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
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
  };
}

// A read the test holds until it says so. `reached` settles when the page has
// asked, so a test can look at the page while the answer is still out without
// guessing how long that takes.
type Held = {
  reached: Promise<void>;
  release: () => void;
  wait: () => Promise<void>;
  // Says the page asked, without waiting for the release.
  reach: () => void;
};

function hold(): Held {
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
    reach,
    wait: () => {
      reach();
      return released;
    },
  };
}

// The answer to the dashboard read. While `held` is set the answer waits for
// the test to release it, so the page is looked at before its first snapshot.
async function mockDashboard(page: Page, state: { held: Held | null }) {
  const prs = [makePR(1), makePR(2), makePR(3)];
  await page.route(
    /\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/,
    async (route: Route) => {
      await state.held?.wait();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(fullDashboard(prs)),
      });
    },
  );
}

const HINT_KEY = 'forge-dashboard.nav-counts';

const pullsLink = (page: Page) =>
  page.locator('header nav a[href="/pull-requests.html"]');

const storedHint = (page: Page) =>
  page.evaluate((key) => sessionStorage.getItem(key), HINT_KEY);

// What an earlier page of this tab left behind: seven pull requests, where the
// mocked dashboard says three, so the two can be told apart.
async function keepHint(page: Page) {
  await page.addInitScript((key) => {
    // Once per tab, so a later page does not bring back what was forgotten.
    if (sessionStorage.getItem('planted')) return;
    sessionStorage.setItem('planted', '1');
    const c = (total: number) => ({ total, failed: 0 });
    sessionStorage.setItem(
      key,
      JSON.stringify({
        branches: c(4),
        pullRequests: c(7),
        issues: c(5),
        releases: c(1),
        bots: c(2),
      }),
    );
  }, HINT_KEY);
}

// The pill as drawn before any snapshot of this page has landed. The fake clock
// runs past the placeholder's show delay, so a page that would swap the number
// for a dash has done it by now.
async function expectNumberNotDash(page: Page, held: Held) {
  await held.reached;
  await page.clock.runFor(1_000);
  await expect(pullsLink(page)).toContainText('3');
  await expect(page.locator('header .nav-pending')).toHaveCount(0);
}

test('the pills keep their numbers while the next page waits for its first answer', async ({
  page,
}) => {
  const state: { held: Held | null } = { held: null };

  await mockDashboard(page, state);
  await page.goto('/pull-requests.html');
  await expect(pullsLink(page)).toContainText('3');

  state.held = hold();
  await page.locator('#account-button').click();
  await page.locator('.account-panel a[href="/settings.html"]').click();
  await expectNumberNotDash(page, state.held);
  state.held.release();

  state.held = hold();
  await page.goto('/');
  await expectNumberNotDash(page, state.held);
  state.held.release();

  state.held = hold();
  await page.goto('/disclaimer.html');
  await expectNumberNotDash(page, state.held);
  state.held.release();

  state.held = hold();
  await page.locator('header nav a[href="/pull-requests.html"]').click();
  await expectNumberNotDash(page, state.held);
  state.held.release();
});

test('the kept numbers give way to the first answer', async ({ page }) => {
  const state: { held: Held | null } = { held: null };
  await mockDashboard(page, state);
  await page.goto('/pull-requests.html');
  await expect(pullsLink(page)).toContainText('3');
  // The last page left seven, and the server is about to say three.
  await page.evaluate((key) => {
    const kept = JSON.parse(sessionStorage.getItem(key) ?? '{}');
    kept.pullRequests.total = 7;
    sessionStorage.setItem(key, JSON.stringify(kept));
  }, HINT_KEY);

  state.held = hold();
  await page.goto('/disclaimer.html');
  await expect(pullsLink(page)).toContainText('7');
  state.held.release();
  await expect(pullsLink(page)).toContainText('3');
  await expect(pullsLink(page)).not.toContainText('7');
});

test('the view transition leaves the page accessible and the layout alone', async ({
  page,
}) => {
  await mockDashboard(page, { held: null });
  await page.goto('/pull-requests.html');
  await expect(pullsLink(page)).toContainText('3');
  const box = await page.locator('header').boundingBox();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect(pullsLink(page)).toContainText('3');
  expect(await page.locator('header').boundingBox()).toEqual(box);
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
});

// What the kept numbers must never do is reach someone with no session. The
// public pages ask nobody for a session, so they wait for the answer to seed.
const SESSION = /\/api\/v1\/auth\/session$/;

for (const path of ['/disclaimer.html', '/privacy.html']) {
  test.describe(`${path} and the kept numbers`, () => {
    test('no number is drawn before the session answers, and none after a 401', async ({
      page,
    }) => {
      const session = hold();
      await keepHint(page);
      await mockDashboard(page, { held: hold() });
      await page.route(SESSION, async (route) => {
        await session.wait();
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'unauthorized' }),
        });
      });
      await page.goto(path);
      await session.reached;
      await expect(pullsLink(page)).toHaveCount(0);

      session.release();
      await expect.poll(() => storedHint(page)).toBeNull();
      await expect(pullsLink(page)).toHaveCount(0);
    });

    test('with a session the kept numbers appear once it answers', async ({
      page,
    }) => {
      const session = hold();
      const state: { held: Held | null } = { held: hold() };
      await keepHint(page);
      await mockDashboard(page, state);
      await page.route(SESSION, async (route) => {
        await session.wait();
        await route.continue();
      });
      await page.goto(path);
      await session.reached;
      await expect(pullsLink(page)).toHaveCount(0);

      session.release();
      // The dashboard is still out, so these are the kept numbers.
      await expect(pullsLink(page)).toContainText('7');
      state.held?.release();
      await expect(pullsLink(page)).toContainText('3');
    });
  });
}

test('a 401 from the dashboard read forgets the kept numbers', async ({
  page,
}) => {
  const asked = hold();
  await keepHint(page);
  await page.route(
    /\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/,
    async (route) => {
      asked.reach();
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'unauthorized' }),
      });
    },
  );
  await page.goto('/settings.html');
  await asked.reached;
  await expect.poll(() => storedHint(page)).toBeNull();
  await expect(pullsLink(page)).toHaveCount(0);
});

test('signing out forgets the kept numbers', async ({ page }) => {
  // The dashboard never answers, so nothing writes the numbers back.
  await keepHint(page);
  await page.route(/\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/, () => {});
  await page.goto('/settings.html');
  await expect(pullsLink(page)).toContainText('7');
  await page.click('#account-button');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.waitForURL(/\/login\.html/);
  expect(await storedHint(page)).toBeNull();
});
