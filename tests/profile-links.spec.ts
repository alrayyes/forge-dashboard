import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { routeImage } from './proxied-image';
import { test } from './server-fixture';

// A person's avatar and name are one link to their page on the forge, on the
// rows and in a dialog's comments. The server builds the address; the page
// only checks it is a web address.
// https://github.com/alrayyes/forge-dashboard/issues/1991
//
// This spec holds the click on an author, which needs a real browser to open
// the new tab. The rest is in web/src/lib/page/profile-links.component.ts.

const AVATAR = 'https://avatars.example.com/u/1';
const PIXEL = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="10" fill="#c0392b"/></svg>',
);

function pr(number: number, title: string, author: string, authorUrl: string) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://github.com/alrayyes/app/pull/${number}`,
    author,
    authorAvatarUrl: author === 'claude' ? AVATAR : '',
    authorUrl,
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
  };
}

const PRS = [
  pr(1, 'With avatar', 'claude', 'https://github.com/claude'),
  pr(2, 'Name only', 'ryan', 'https://github.com/ryan'),
  pr(3, 'Deleted account', 'ghost', ''),
  pr(4, 'Unsafe address', 'mallory', 'javascript:alert(1)'),
];

async function mock(page: Page) {
  await routeImage(page, 'https://avatars.example.com/**', (route: Route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PIXEL }),
  );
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
          pullRequests: PRS,
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
}

async function openPulls(page: Page) {
  await mock(page);
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(PRS.length);
}

const author = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: title }).locator('.author');

test.describe('Profile links (#1991)', () => {
  test('clicking the author goes to the forge and does not open the row', async ({
    page,
  }) => {
    await openPulls(page);
    await page
      .context()
      .route('https://github.com/**', (route: Route) =>
        route.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }),
      );
    const popup = page.waitForEvent('popup');
    await author(page, 'With avatar').getByRole('link').click();
    await (await popup).waitForURL('https://github.com/claude');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
