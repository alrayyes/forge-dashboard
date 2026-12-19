import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { openActionsDialog, openMoreActions } from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// https://github.com/alrayyes/forge-dashboard/issues/3271
//
// On a short screen (a phone held sideways, 400% zoom) the header and footer
// of the details dialog are flex: none, so the description and comments got a
// strip of 14% of the height or less. The body keeps a usable minimum and the
// dialog scrolls as a whole when that does not fit.

const now = new Date().toISOString();
const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

const pr = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'Add structured logging to every request handler in the API',
  url: 'https://example.com/42',
  author: 'ryankes',
  draft: false,
  ci: 'failure',
  labels: [
    { name: 'kind/feature', color: 'a2eeef' },
    { name: 'topic/logging', color: 'cccccc' },
  ],
  createdAt: now,
  updatedAt: now,
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
};

const long = Array.from(
  { length: 30 },
  (_, i) => `Paragraph ${i} of a long description.`,
).join('\n\n');

async function open(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: now,
          forges: [forgeHealth('github')],
          pullRequests: [pr],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: {
            text: long,
            format: 'markdown',
            truncated: false,
            edited: false,
            reactions: noReactions,
          },
          comments: Array.from({ length: 12 }, (_, i) => ({
            id: `c${i}`,
            author: { login: 'alice', avatarUrl: '' },
            createdAt: now,
            updatedAt: null,
            edited: false,
            text: `Comment ${i}`,
            format: 'markdown',
            truncated: false,
            reactions: noReactions,
          })),
          commentCount: 12,
          commentsTruncated: false,
          releaseNotes: null,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row')).toHaveCount(1);
  const dialog = await openActionsDialog(page.locator('#pr-rows .row').first());
  await expect(dialog.locator('.details-body .markdown').first()).toBeVisible();
  return dialog;
}

for (const size of [
  { width: 667, height: 375 },
  { width: 844, height: 390 },
  { width: 320, height: 256 },
]) {
  test(`${size.width}x${size.height}: the body keeps 120px and every footer and menu action is reachable`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const dialog = await open(page);

    await expect
      .poll(
        async () =>
          (await dialog.locator('.details-body').boundingBox())?.height,
      )
      .toBeGreaterThanOrEqual(120);

    // Close lives in the state pill's menu (#7278). Rebase and Hide sit in the
    // ⋯ menu (#7282), the rest in the footer: all of them have to stay
    // reachable, the pill's Close included.
    const reachable = async (button: Locator) => {
      await button.scrollIntoViewIfNeeded();
      await expect
        .poll(async () => {
          const box = await button.boundingBox();
          if (!box) return 'missing';
          return {
            y: box.y >= 0,
            bottom: box.y + box.height <= size.height + 1,
            x: box.x >= 0,
            right: box.x + box.width <= size.width + 1,
          };
        })
        .toEqual({ y: true, bottom: true, x: true, right: true });
    };
    await dialog.locator('#details-state-pill').click();
    const closeItem = page.getByRole('menuitem', {
      name: 'Close pull request',
      exact: true,
    });
    await expect(closeItem).toBeVisible();
    await reachable(closeItem);
    await page.keyboard.press('Escape');
    await openMoreActions(page);
    // What is left is the footer's own buttons and the ⋯ menu's items.
    const buttons = dialog
      .locator('.details-footer')
      .getByRole('button')
      .or(page.getByRole('menuitem'));
    expect(await buttons.count()).toBeGreaterThanOrEqual(2);
    for (const button of await buttons.all()) await reachable(button);

    await expect
      .poll(() =>
        page.evaluate(() => {
          const d = document.querySelector('.details-dialog') as HTMLElement;
          return d.scrollWidth - d.clientWidth;
        }),
      )
      .toBeLessThanOrEqual(0);
  });
}

// The minimum must not become a fixed size: with room to spare the body
// grows into it, as it did before (152px body, 351px dialog on main).
test('844x390: the dialog fills its 90vh cap and the body is no smaller than before', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  const dialog = await open(page);
  await expect
    .poll(
      async () => (await dialog.locator('.details-body').boundingBox())?.height,
    )
    .toBeGreaterThanOrEqual(150);
  await expect
    .poll(async () => (await dialog.boundingBox())?.height)
    .toBeGreaterThanOrEqual(Math.floor(390 * 0.9) - 1);
});

test('390x844 portrait: the body still takes more than half the height', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await open(page);
  await expect
    .poll(
      async () => (await dialog.locator('.details-body').boundingBox())?.height,
    )
    .toBeGreaterThan(844 / 2);
});

// https://github.com/alrayyes/forge-dashboard/issues/3404
//
// At 500px of height the footer actions must be on screen once the one
// scroll region is scrolled to its end, and tall enough to touch.
for (const size of [
  { width: 320, height: 500 },
  { width: 390, height: 500 },
]) {
  test(`${size.width}x${size.height}: scrolled to the end, the footer actions are on screen and 44px tall`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const dialog = await open(page);
    await dialog.evaluate((d) => {
      d.scrollTop = d.scrollHeight;
    });
    const buttons = dialog.locator('.details-footer').getByRole('button');
    for (const button of await buttons.all()) {
      await expect
        .poll(async () => {
          const box = await button.boundingBox();
          if (!box) return 'missing';
          return {
            y: box.y >= 0,
            bottom: box.y + box.height <= size.height + 1,
            tall: box.height >= 44,
          };
        })
        .toEqual({ y: true, bottom: true, tall: true });
    }
  });
}

// Criterion 4 of #3404: the issue details dialog shares the component.
test('320x500 issue dialog: the state pill is on screen and the footer holds no buttons', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 500 });
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: now,
          forges: [forgeHealth('github')],
          pullRequests: [],
          issues: [
            {
              forge: 'github',
              repo: 'alrayyes/a-very-long-repository-name-for-the-dialog',
              number: 7,
              title:
                'The page loses its place when a long title wraps over several lines',
              url: 'https://example.com/issues/7',
              author: 'ryankes',
              labels: [
                { name: 'kind/bug', color: 'd73a4a' },
                { name: 'topic/layout', color: 'cccccc' },
                { name: 'a-rather-long-label-name', color: 'ffcc00' },
              ],
              createdAt: now,
              updatedAt: now,
            },
          ],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.route('**/api/v1/issues/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        issueDetailsBody({
          description: {
            text: long,
            format: 'markdown',
            truncated: false,
            edited: false,
            reactions: noReactions,
          },
          comments: [],
          commentCount: 0,
          commentsTruncated: false,
        }),
      ),
    }),
  );
  await page.goto('/issues.html');
  await page.locator('#issue-rows .row').getByRole('button').first().click();
  const dialog = page.getByRole('dialog', { name: /^Issue details/ });
  await expect(dialog.locator('.details-body .markdown').first()).toBeVisible();
  // The close and reopen actions moved into the state pill's menu (#7278), so
  // the footer holds no buttons and takes no room on a short screen.
  await expect(dialog.locator('.details-actions button')).toHaveCount(0);
  await dialog.evaluate((d) => {
    d.scrollTop = 0;
  });
  await expect
    .poll(async () => {
      const box = await dialog.locator('.state-menu-pill').boundingBox();
      if (!box) return 'missing';
      return {
        y: box.y >= 0,
        bottom: box.y + box.height <= 501,
        tall: box.height >= 44,
      };
    })
    .toEqual({ y: true, bottom: true, tall: true });
});
