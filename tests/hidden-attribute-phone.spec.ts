import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A control carrying the hidden attribute has to stay hidden at every width.
// The phone touch-target rule gave labels with a checkbox display:inline-flex,
// which outranks the browser's [hidden] rule, so the "Hide Dependency
// Dashboard" box still showed at 390px once the setting already applied it.
// https://github.com/alrayyes/forge-dashboard/issues/6175

const SIZES = [
  { name: 'phone', width: 390, height: 800 },
  { name: 'tablet', width: 768, height: 900 },
  { name: 'desktop', width: 1280, height: 800 },
];

async function open(page: Page, url: string) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard([]),
        // The setting that hides the Dependency Dashboard is on.
        hideDependencyDashboard: true,
      }),
    }),
  );
  await page.goto(url);
}

for (const path of ['/issues.html', '/insights.html']) {
  for (const size of SIZES) {
    test(`${path} keeps hidden controls hidden at ${size.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await open(page, path);
      const checkbox = page.locator('#issue-hide-dependency-dashboard');
      await expect(checkbox).toHaveCount(1);
      await expect(checkbox).toBeHidden();

      const shown = await page.evaluate(() =>
        [...document.querySelectorAll('[hidden]')]
          .filter((el) => getComputedStyle(el).display !== 'none')
          .map((el) => `${el.tagName.toLowerCase()}.${el.className}`),
      );
      expect(shown, 'elements with [hidden] that still draw').toEqual([]);

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}
