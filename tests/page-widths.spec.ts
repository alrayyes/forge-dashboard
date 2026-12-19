import { expect } from '@playwright/test';
import { test } from './server-fixture';

// #1109: settings was 640px, admin 760px and the other narrow pages 720px,
// so the content jumped sideways moving between them. One width for the
// narrow pages; the dashboard and issues stay full width, and Insights, with
// its two columns, is wider (#6195, tested with the component).
const NARROW_PAGES = [
  { path: '/settings.html', wrap: '.settings-wrap' },
  { path: '/changelog.html', wrap: '.changelog-wrap' },
  { path: '/disclaimer.html', wrap: '.legal-wrap' },
  { path: '/privacy.html', wrap: '.legal-wrap' },
  { path: '/licence.html', wrap: '.legal-wrap' },
];

test.describe('narrow pages share one width (#1109)', { tag: '@smoke' }, () => {
  test('every narrow page is 720px wide on a wide screen', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    const widths: Record<string, number> = {};
    for (const { path, wrap } of NARROW_PAGES) {
      await page.goto(path);
      const box = await page.locator(wrap).first().boundingBox();
      widths[path] = Math.round(box?.width ?? 0);
    }
    expect(widths).toEqual(
      Object.fromEntries(NARROW_PAGES.map(({ path }) => [path, 720])),
    );
  });
});
