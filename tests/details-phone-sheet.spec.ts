import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { pullRequestDetailsBody } from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';
import { settle } from './settle-helper';

// The pull request dialog is a full-screen sheet on a phone, and on a phone
// held sideways too (#6180): below 761px wide, or under 501px tall.

const pr = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 1,
  title: 'Pull request 1',
  url: 'https://example.com/1',
  author: 'claude',
  draft: false,
  kind: 'regular',
  ci: 'success',
  labels: [] as { name: string; color: string }[],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  mergeStatus: 'mergeable',
  behind: false,
  closesIssues: [],
};

async function open(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({ json: fullDashboard([pr]) }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route) =>
    route.fulfill({
      json: pullRequestDetailsBody({
        description: {
          text: 'A long description. '.repeat(300),
          format: 'markdown',
          truncated: false,
          edited: false,
          reactions: {
            thumbsUp: { count: 0, logins: [] },
            thumbsDown: { count: 0, logins: [] },
          },
        },
        comments: [],
        commentCount: 0,
        commentsTruncated: false,
        releaseNotes: null,
      }),
    }),
  );
  await page.goto('/pull-requests.html');
  await page.locator('#pr-rows .row button.title').first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await settle(page);
}

for (const [width, height] of [
  [390, 700],
  [844, 390],
  [1280, 700],
] as const) {
  test(`the dialog at ${width}x${height} is ${width === 1280 ? 'a centred dialog' : 'a full-screen sheet'} and passes axe`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const dialog = page.locator('dialog.details-dialog');
    const box = (await dialog.boundingBox())!;
    if (width === 1280) {
      expect(box.width).toBeLessThan(width);
    } else {
      expect(box).toMatchObject({ x: 0, y: 0, width, height });
      // The body scrolls and the header's close button stays on screen (the
      // footer buttons are covered by the component test).
      const body = dialog.locator('.details-body');
      expect(await body.evaluate((n) => n.scrollHeight > n.clientHeight)).toBe(
        true,
      );
      const close = (await dialog
        .getByRole('button', { name: 'Close' })
        .first()
        .boundingBox())!;
      expect(close.y).toBeGreaterThanOrEqual(0);
      expect(close.y + close.height).toBeLessThanOrEqual(height);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  });
}
