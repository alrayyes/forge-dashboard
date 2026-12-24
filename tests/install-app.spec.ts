import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './server-fixture';

// The head tags a phone reads to install the app, as the built binary serves
// them: on the sign-in page, which needs no session, and on a signed-in one.
// The manifest and image routes are covered in internal/api/install_test.go.
// https://github.com/alrayyes/forge-dashboard/issues/6846

for (const path of ['/login.html', '/settings.html']) {
  test(`${path} carries what installing needs`, async ({ page, request }) => {
    await page.goto(path);

    const manifestURL = await page
      .locator('link[rel="manifest"]')
      .getAttribute('href');
    const manifest = await (await request.get(manifestURL ?? '')).json();
    expect(manifest).toMatchObject({
      name: 'Forge Board',
      start_url: '/',
      display: 'standalone',
    });
    for (const image of [...manifest.icons, ...manifest.screenshots]) {
      expect((await request.get(image.src)).status(), image.src).toBe(200);
    }

    const touchIcon = await page
      .locator('link[rel="apple-touch-icon"]')
      .getAttribute('href');
    expect((await request.get(touchIcon ?? '')).status()).toBe(200);
    await expect(
      page.locator('meta[name="apple-mobile-web-app-title"]'),
    ).toHaveAttribute('content', 'Forge Board');
    await expect(
      page.locator('meta[name="theme-color"][media*="light"]'),
    ).toHaveAttribute('content', '#eef1f6');
    await expect(
      page.locator('meta[name="theme-color"][media*="dark"]'),
    ).toHaveAttribute('content', '#0b0f14');
  });
}

test('a picked theme colours the status bar before the app starts', async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([
    { name: 'forge-board-theme', value: 'dark', url: baseURL ?? '' },
  ]);
  // No script but the inline one runs, so only it can have done this.
  await page.route('**/_app/**', (route) => route.abort());
  await page.goto('/login.html');

  await expect(
    page.locator('meta[name="theme-color"][media*="light"]'),
  ).toHaveAttribute('content', '#0b0f14');
});

test('Settings offers to install once the browser says it can', async ({
  page,
}) => {
  await page.goto('/settings.html');
  const card = page.locator('#install-help');
  // Nothing to offer yet, so no card (#8500).
  await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible();
  await expect(card).toHaveCount(0);

  // Stands in for Chrome's own event, which a test browser never fires.
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(event, {
      prompt: async () => {
        document.body.dataset.prompted = 'yes';
      },
    });
    window.dispatchEvent(event);
  });
  const results = await new AxeBuilder({ page })
    .include('#install-help')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
  await card.getByRole('button', { name: 'Install app' }).click();

  await expect(page.locator('body')).toHaveAttribute('data-prompted', 'yes');
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Appearance' })).toBeFocused();
});
