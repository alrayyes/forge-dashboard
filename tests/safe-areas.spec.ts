import type { Page } from '@playwright/test';
import { expect, test } from './server-fixture';

// Installed on a phone with a notch, the page covers the whole screen, so the
// header and the tab bar keep out of the safe areas themselves. Chrome can be
// told what those are, which stands in for the notch.
// https://github.com/alrayyes/forge-dashboard/issues/6846

async function notch(
  page: Page,
  insets: { top?: number; right?: number; bottom?: number; left?: number },
) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
}

async function box(page: Page, selector: string) {
  const found = await page.locator(selector).first().boundingBox();
  expect(found, selector).not.toBeNull();

  return found as { x: number; y: number; width: number; height: number };
}

test('upright, the header and the tab bar clear the notch and the home bar', {
  tag: '@smoke',
}, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await notch(page, { top: 47, bottom: 34 });
  await page.goto('/settings.html');

  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
    'content',
    /viewport-fit=cover/,
  );
  expect((await box(page, 'header .brand')).y).toBeGreaterThanOrEqual(47);
  const tab = await box(page, '.bottom-nav-link');
  expect(tab.y + tab.height).toBeLessThanOrEqual(844 - 34);
});

test('sideways, nothing sits under the notch or the home bar', {
  tag: '@smoke',
}, async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await notch(page, { left: 47, right: 47, bottom: 21 });
  await page.goto('/settings.html');

  const header = await box(page, 'header');
  expect(header.x).toBeGreaterThanOrEqual(47);
  expect(header.x + header.width).toBeLessThanOrEqual(844 - 47);
  await page.keyboard.press('End');
  await expect
    .poll(async () => {
      const footer = await box(page, 'footer');

      // Whole pixels: the text heights leave fractions behind.
      return Math.floor(footer.y + footer.height);
    })
    .toBeLessThanOrEqual(390 - 21);
});
