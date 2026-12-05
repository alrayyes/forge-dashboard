import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import {
  closeStream,
  installFakeStream,
  pushNamedStream,
} from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #5739 and #5740: the server tells an open stream it is restarting, just
// before it closes it. The page says so calmly, names no forge, and clears the
// words when the stream is back.

async function open(page: Page, state = { failing: false }) {
  await installFakeStream(page);
  await page.route(/\/api\/v1\/dashboard(\?.*)?$/, (route) =>
    state.failing
      ? route.fulfill({ status: 503, body: 'restarting' })
      : route.fulfill({
          json: dashboardBody({
            readIntervalSeconds: 1,
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github')],
            pullRequests: [],
            issues: [],
            repos: [],
            hiddenDrafts: 0,
          }),
        }),
  );
  await page.goto('/pull-requests.html');
}

// The stream opens after the first read has answered, so the page may not be
// listening yet: send the event until it shows.
async function sayRestarting(page: Page) {
  await expect(async () => {
    await pushNamedStream(page, 'restarting', { restarting: true });
    await expect(banner(page)).toBeVisible({ timeout: 500 });
  }).toPass();
}

const banner = (page: Page) => page.locator('#error-banner');

test.describe('the restarting event (#5739)', () => {
  test('says Updating, calmly, then clears when the stream reconnects', async ({
    page,
  }) => {
    await open(page);
    await expect(banner(page)).toHaveCount(0);

    await sayRestarting(page);
    await expect(banner(page)).toHaveText(/Updating\. Back in a moment\./);
    await expect(banner(page)).toHaveAttribute('role', 'status');
    await expect(banner(page)).not.toContainText(/GitHub|Forgejo|unreachable/);
    await expect(page.locator('#unreachable-banner')).toHaveCount(0);

    // The server closes the stream; the page opens it again by itself.
    await closeStream(page);
    await expect(banner(page)).toHaveCount(0, { timeout: 10_000 });
  });

  test('a failed read does not replace the banner while it shows', async ({
    page,
  }) => {
    const state = { failing: false };
    await open(page, state);
    await sayRestarting(page);
    state.failing = true;
    // The poll runs every second now and fails; give it a few rounds.
    const failed = page.waitForResponse(
      (r) => r.status() === 503 && !r.url().includes('/stream'),
    );
    await failed;
    await page.waitForTimeout(300);
    await expect(banner(page)).toHaveText(/Updating\./);
    await expect(banner(page)).not.toContainText('Could not refresh');
  });

  test('ignores an event that is not exactly {"restarting":true}', async ({
    page,
  }) => {
    await open(page);
    // Only the exact event shows the banner, so a listening page proves itself
    // by the last one; the ones before it must have left nothing.
    await expect(async () => {
      await pushNamedStream(page, 'restarting', { restarting: false });
      await pushNamedStream(page, 'restarting', { restarting: true, more: 1 });
      await pushNamedStream(page, 'restarting', 'soon');
      await expect(banner(page)).toHaveCount(0);
      await pushNamedStream(page, 'restarting', { restarting: true });
      await expect(banner(page)).toBeVisible({ timeout: 500 });
    }).toPass();
  });

  for (const [name, size] of [
    ['desktop', { width: 1280, height: 800 }],
    ['390px', { width: 390, height: 844 }],
  ] as const) {
    test(`has no axe violations at ${name}, and says it in words`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await open(page);
      await sayRestarting(page);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
});
