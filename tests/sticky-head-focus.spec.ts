import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The list card header sticks to the top of the screen while the list scrolls.
// Shift+Tab to a row control above the fold scrolls it in only until it is
// flush with the top edge, which put it under the header. `scroll-padding-top`
// keeps it clear (WCAG 2.2 SC 2.4.11 Focus Not Obscured). The check needs real
// layout and a real scroll, which no lower layer gives.
//
// 200% zoom is a window half as wide: 640px wide here, tall enough that the
// header still sticks (a screen 480px tall or less releases it).
//
// It runs on the Issues page: on a phone a header carrying a bulk button or
// switch is far taller than 64px and isn't sticky at all.

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

const issues = Array.from({ length: 25 }, (_, i) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: i + 1,
  title: `Change number ${i + 1} with a reasonably long title that wraps`,
  url: `https://example.com/issues/${i + 1}`,
  author: 'ryankes',
  labels: [{ name: 'bug', color: 'd73a4a' }],
  createdAt: ago(60 + i),
  updatedAt: ago(i),
}));

async function mock(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([], issues)),
    }),
  );
}

const SIZES = [
  { name: '390px', width: 390, height: 844 },
  { name: '200% zoom (640px wide)', width: 640, height: 900 },
] as const;

for (const { name, width, height } of SIZES) {
  test(`Shift+Tab to a row control clears the sticky card header at ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await mock(page);
    await page.goto('/issues.html');
    await expect(page.locator('#issue-rows > .row').first()).toBeVisible();
    const head = page.locator('section.board > .board-head');
    await expect(head).toHaveCSS('position', 'sticky');

    // Start from the last row's control so every move is upward.
    await page
      .locator('#issue-rows > .row')
      .last()
      .locator('a, button')
      .last()
      .focus();

    const hidden: string[] = [];
    let visited = 0;
    for (let i = 0; i < 400; i++) {
      await page.keyboard.press('Shift+Tab');
      const hit = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        const bar = document.querySelector('section.board > .board-head');
        if (!el || !bar || !el.closest('#issue-rows > .row')) return null;
        return {
          label: `${el.tagName} ${(el.textContent ?? '').trim().slice(0, 30)}`,
          top: el.getBoundingClientRect().top,
          headBottom: bar.getBoundingClientRect().bottom,
        };
      });
      if (!hit) continue;
      visited++;
      // Half a pixel of rounding is not a covered control.
      if (hit.top < hit.headBottom - 0.5) {
        hidden.push(
          `${hit.label}: top ${hit.top} < header bottom ${hit.headBottom}`,
        );
      }
    }
    expect(visited).toBeGreaterThan(20);
    expect(hidden).toEqual([]);
  });
}
