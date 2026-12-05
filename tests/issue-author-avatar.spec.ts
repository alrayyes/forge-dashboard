import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { proxiedImage, routeImage } from './proxied-image';
import { test } from './server-fixture';

// An issue row shows the avatar of whoever filed it left of their name when
// the forge supplied one, and the plain name when it did not, as a pull
// request row does.
// https://github.com/alrayyes/forge-dashboard/issues/2000

const AVATAR = 'https://avatars.example.com/u/1';

const PIXEL = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="10" fill="#c0392b"/></svg>',
);

function issue(number: number, title: string, authorAvatarUrl: string) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://github.com/alrayyes/app/issues/${number}`,
    author: 'claude',
    authorAvatarUrl,
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
  };
}

const ISSUES = [
  issue(1, 'With avatar', AVATAR),
  issue(2, 'No avatar', ''),
  issue(3, 'Plain http avatar', 'http://avatars.example.com/u/3'),
  issue(4, 'Broken avatar', 'https://avatars.example.com/broken'),
];

async function open(page: Page) {
  await routeImage(page, 'https://avatars.example.com/u/1', (route: Route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: PIXEL }),
  );
  await routeImage(page, 'https://avatars.example.com/broken', (route: Route) =>
    route.abort(),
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
          pullRequests: [],
          issues: ISSUES,
          openIssueCount: ISSUES.length,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/issues.html');
  await expect(page.locator('#issue-rows > .row')).toHaveCount(ISSUES.length);
}

const author = (page: Page, title: string) =>
  page.locator('#issue-rows > .row', { hasText: title }).locator('.author');

test.describe('Issue row author avatar (#2000)', () => {
  test('shows the forge avatar next to the name', async ({ page }) => {
    await open(page);
    const cell = author(page, 'With avatar');
    await expect(cell.locator('img')).toHaveAttribute(
      'src',
      proxiedImage(AVATAR),
    );
    await expect(cell).toContainText('claude');
  });

  test('the avatar is decorative, the name already says who', async ({
    page,
  }) => {
    await open(page);
    await expect(author(page, 'With avatar').locator('img')).toHaveAttribute(
      'alt',
      '',
    );
  });

  test('the narrow layout drops the whole author cell, avatar included', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 800, height: 900 });
    await open(page);
    await expect(author(page, 'With avatar')).toBeHidden();
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`rows with avatars have no accessibility violations in ${theme} mode`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme });
      await open(page);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }

  test('rows have no accessibility violations on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await open(page);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('no avatar draws the initial on a circle and the name once', async ({
    page,
  }) => {
    await open(page);
    const cell = author(page, 'No avatar');
    await expect(cell).toHaveText('claude');
    await expect(cell.locator('img')).toHaveCount(0);
    const placeholder = cell.locator('.avatar-placeholder');
    await expect(placeholder).toHaveCount(1);
    await expect(placeholder).toHaveAttribute('aria-hidden', 'true');
    // Retries until the stylesheet has sized and drawn the placeholder.
    await expect
      .poll(async () => {
        const box = await placeholder.boundingBox();
        return [box?.width, box?.height];
      })
      .toEqual([20, 20]);
    await expect
      .poll(() =>
        placeholder.evaluate((el) => getComputedStyle(el, '::before').content),
      )
      .toBe('"C"');
  });

  test('every author name starts at the same x with or without an avatar (#3868)', async ({
    page,
  }) => {
    await open(page);
    const xs: number[] = [];
    for (const title of [
      'With avatar',
      'No avatar',
      'Plain http avatar',
      'Broken avatar',
    ]) {
      const box = await author(page, title)
        .locator('.author-name')
        .boundingBox();
      xs.push(Math.round(box?.x ?? -1));
    }
    expect(new Set(xs).size).toBe(1);
    expect(xs[0]).toBeGreaterThan(0);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`the placeholder initial has 4.5:1 contrast in ${theme} mode (#3868)`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme });
      await open(page);
      const placeholder = author(page, 'No avatar').locator(
        '.avatar-placeholder',
      );
      const lum = (css: string) => {
        const [r, g, b] = (css.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
          const c = Number(v) / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      // Retries until the stylesheet has painted both colours.
      await expect
        .poll(async () => {
          const [fg, bg] = await placeholder.evaluate((el) => [
            getComputedStyle(el, '::before').color,
            getComputedStyle(el).backgroundColor,
          ]);
          const [hi, lo] = [lum(fg), lum(bg)].sort((x, y) => y - x);
          return (hi + 0.05) / (lo + 0.05);
        })
        .toBeGreaterThanOrEqual(4.5);
    });
  }

  test('an http avatar is never loaded', async ({ page }) => {
    await open(page);
    await expect(author(page, 'Plain http avatar').locator('img')).toHaveCount(
      0,
    );
    await expect(
      author(page, 'Plain http avatar').locator('.avatar-placeholder'),
    ).toHaveCount(1);
  });

  test('an avatar that fails to load swaps to the placeholder in place', async ({
    page,
  }) => {
    await open(page);
    const cell = author(page, 'Broken avatar');
    await expect(cell.locator('img')).toHaveCount(0);
    await expect(cell.locator('.avatar-placeholder')).toHaveCount(1);
    await expect(cell).toHaveText('claude');
  });
});
