import type { Page } from '@playwright/test';
import { fullMilestoneIssues } from './milestone-issues-body-helper';
import { fullDashboard } from './server-fields-helper';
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

test('upright, the header and the tab bar clear the notch and the home bar', async ({
  page,
}) => {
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

test('sideways, nothing sits under the notch or the home bar', async ({
  page,
}) => {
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

// A dialog is drawn over the page, so the page's own padding does not reach it.
// What is left inside its padding has to be clear of the notch by itself.
async function clearArea(page: Page, selector: string) {
  return page.locator(selector).evaluate((dialog) => {
    const rect = dialog.getBoundingClientRect();
    const style = getComputedStyle(dialog);

    return {
      top: Math.ceil(rect.top + Number.parseFloat(style.paddingTop)),
      left: rect.left + Number.parseFloat(style.paddingLeft),
      right: rect.right - Number.parseFloat(style.paddingRight),
      // Whole pixels: a height in vh leaves fractions behind.
      bottom: Math.floor(rect.bottom - Number.parseFloat(style.paddingBottom)),
    };
  });
}

async function openMilestoneDialog(page: Page) {
  const pull = {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 1,
    title: 'In a milestone',
    url: 'https://github.com/alrayyes/app/pull/1',
    author: 'claude',
    ci: 'success',
    kind: 'regular',
    draft: false,
    labels: [],
    mergeStatus: 'mergeable',
    behind: false,
    milestone: { number: 1, title: 'v2.0' },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({ json: fullDashboard([pull], []) }),
  );
  await page.route('**/api/v1/milestones/**', (route) =>
    route.fulfill({
      json: fullMilestoneIssues({
        repo: 'alrayyes/app',
        milestone: {
          number: 1,
          title: 'v2.0',
          state: 'open',
          dueOn: null,
          url: 'https://github.com/alrayyes/app/milestone/1',
        },
        openCount: 0,
        closedCount: 0,
        complete: true,
        items: [],
        pullRequests: {},
        moreUrl: 'https://github.com/alrayyes/app/milestone/1',
      }),
    }),
  );
  await page.goto('/pull-requests.html');
  await page.getByRole('button', { name: 'Milestone: v2.0' }).click();
}

const DIALOGS = [
  { name: 'milestone', selector: '.ms-dialog', open: openMilestoneDialog },
  {
    name: 'advisories',
    selector: '.adv-dialog',
    // Its place on the screen is the same with nothing in it.
    open: async (page: Page) => {
      await page.goto('/');
      await page
        .locator('.adv-dialog')
        .evaluate((dialog: HTMLDialogElement) => dialog.showModal());
    },
  },
];

const HELD = [
  { width: 390, height: 844, insets: { top: 47, bottom: 34 } },
  { width: 844, height: 390, insets: { left: 47, right: 47, bottom: 21 } },
  { width: 667, height: 375, insets: { left: 47, right: 47, bottom: 21 } },
];

for (const { name, selector, open } of DIALOGS) {
  for (const { width, height, insets } of HELD) {
    test(`the ${name} dialog at ${width}px clears the safe areas`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await notch(page, insets);
      await open(page);
      // A phone's scrollbar is drawn over the page and takes no width.
      await page.addStyleTag({ content: 'html { scrollbar-width: none; }' });
      await expect(page.locator(selector)).toBeVisible();

      const area = await clearArea(page, selector);
      // The milestone dialog is a full-screen sheet on a phone: its header
      // starts below the notch.
      if (name === 'milestone')
        expect(area.top).toBeGreaterThanOrEqual(insets.top ?? 0);
      expect(area.left).toBeGreaterThanOrEqual(insets.left ?? 0);
      expect(area.right).toBeLessThanOrEqual(width - (insets.right ?? 0));
      expect(area.bottom).toBeLessThanOrEqual(height - insets.bottom);
    });
  }
}
