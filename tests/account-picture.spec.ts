import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { routeImage } from './proxied-image';
import { test } from './server-fixture';
import { settingsSummaryBody } from './settings-body-helper';

// The layout reads the linked account's picture and hands it to the header's
// button and the More sheet's account row (#8450). A journey, since only the
// assembled app does that read; a picture that fails, and which forge wins,
// are component and unit tests. The server here has no forge to link, so the
// link and its picture are dummies.

const PICTURE = 'https://avatars.example.test/demo-owner.png';
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#1f6feb"/><circle cx="4" cy="3" r="1.6" fill="#fff"/><path d="M1 8c0-4 6-4 6 0z" fill="#fff"/></svg>';
const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(tags).analyze()).violations;
const loaded = (page: Page, holder: string) =>
  expect
    .poll(() =>
      page
        .locator(`${holder} img`)
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBeGreaterThan(0);

for (const scheme of ['light', 'dark'] as const) {
  test(`the account button and the More row show the forge picture, ${scheme}`, async ({
    page,
  }) => {
    await page.route('**/api/v1/settings/summary', (route) =>
      route.fulfill({
        json: settingsSummaryBody({
          githubOAuthConnected: true,
          githubLogin: 'demo-owner',
          githubAvatarUrl: PICTURE,
        }),
      }),
    );
    await routeImage(page, PICTURE, (route) =>
      route.fulfill({ contentType: 'image/svg+xml', body: SVG }),
    );
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/settings.html');

    await loaded(page, '#account-button');
    await page.locator('#account-button').click();
    await loaded(page, '.account-panel');
    expect(await violations(page)).toEqual([]);

    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: /^More/ }).click();
    await loaded(page, '.more-account');
    expect(await violations(page)).toEqual([]);
  });
}
