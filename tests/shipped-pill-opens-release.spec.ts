import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { issueDetailsBody } from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';
import { setTheme } from './theme-helper';

// The "Shipped in vX" pill on a row opens that release in the release dialog,
// the one the Branches page's latest-release chip opens, on a plain click. A
// modified click and "open in new tab" keep the forge link. Only a real
// browser can show the module-mounted dialog, the focus return and the link's
// default action together, so no component test stands in for this.
// https://github.com/alrayyes/forge-dashboard/issues/8426

const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const RELEASES = [
  {
    tag: 'v1.4.0',
    url: 'https://example.com/acme/shipped/releases/tag/v1.4.0',
    publishedAt: ago(60),
    name: 'Release v1.4.0',
    prerelease: false,
  },
  {
    tag: 'v1.3.2',
    url: 'https://example.com/acme/shipped/releases/tag/v1.3.2',
    publishedAt: ago(600),
    name: 'Release v1.3.2',
    prerelease: false,
  },
];

const ISSUE = {
  forge: 'github',
  repo: 'acme/shipped',
  number: 7,
  title: 'The page loses its place',
  url: 'https://example.com/acme/shipped/issues/7',
  author: 'demo-dev',
  authorAvatarUrl: '',
  labels: [],
  createdAt: ago(120),
  updatedAt: ago(5),
  shippedIn: RELEASES,
};

const reactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

function releaseBody(tag: string) {
  return JSON.stringify({
    tag,
    name: `Release ${tag}`,
    url: `https://example.com/acme/shipped/releases/tag/${tag}`,
    publishedAt: '2026-10-01T10:00:00Z',
    prerelease: false,
    author: null,
    notes: {
      text: `## Fixes\n- Notes for ${tag}.`,
      format: 'markdown',
      truncated: false,
      edited: false,
      reactions,
    },
  });
}

async function open(page: Page, status = 200) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([], [ISSUE])),
    }),
  );
  await page.route('**/api/v1/releases/details*', (route: Route) => {
    const tag = new URL(route.request().url()).searchParams.get('tag') ?? '';

    return status === 200
      ? route.fulfill({
          status,
          contentType: 'application/json',
          body: releaseBody(tag),
        })
      : route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'release not found' }),
        });
  });
  await page.goto('/issues.html');
  await expect(page.locator('#issue-rows .row')).toHaveCount(1);
}

const pill = (page: Page) =>
  page.locator('#issue-rows .row').getByTestId('shipped-pill').first();
const dialog = (page: Page) => page.locator('dialog.details-dialog[open]');

test.describe('the Shipped in pill opens the release dialog', () => {
  test('a plain click opens the release notes with Open on forge, and Escape returns focus to the pill', async ({
    page,
  }) => {
    await open(page);

    await expect(pill(page)).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(pill(page)).toHaveAttribute('href', RELEASES[0].url);
    await pill(page).click();

    await expect(dialog(page)).toBeVisible();
    await expect(
      dialog(page).getByRole('heading', { name: 'Release v1.4.0' }),
    ).toBeVisible();
    await expect(dialog(page).getByText('Notes for v1.4.0.')).toBeVisible();
    await expect(dialog(page).locator('a.open-on-forge')).toHaveAttribute(
      'href',
      RELEASES[0].url,
    );
    expect(page.url()).toContain('/issues.html');

    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(pill(page)).toBeFocused();
  });

  test('Enter on the focused pill opens it too', async ({ page }) => {
    await open(page);
    await pill(page).focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeVisible();
  });

  test('a modified click keeps the forge link and opens no dialog', async ({
    page,
    context,
  }) => {
    await open(page);

    const popup = context.waitForEvent('page');
    await pill(page).click({ modifiers: ['ControlOrMeta'] });
    const tab = await popup;

    expect(tab.url()).toBe(RELEASES[0].url);
    await expect(dialog(page)).toBeHidden();
  });

  test('a release the server cannot find shows the same unavailable state', async ({
    page,
  }) => {
    await open(page, 404);
    await pill(page).click();

    await expect(dialog(page).getByRole('alert')).toContainText(
      'Could not load the details: release not found',
    );
  });

  test('the issue dialog hands over: its pill closes it and opens the release, and closing returns focus to the row', async ({
    page,
  }) => {
    await open(page);
    await page.route('**/api/v1/issues/details*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          issueDetailsBody({
            description: {
              text: 'It jumps.',
              format: 'markdown',
              truncated: false,
              edited: false,
              reactions,
            },
            comments: [],
            commentCount: 0,
            commentsTruncated: false,
            closeReasonSupported: false,
            shippedIn: RELEASES,
          }),
        ),
      }),
    );
    const title = page
      .locator('#issue-rows .row')
      .getByRole('button', { name: /^#7 / });
    await title.click();
    await expect(dialog(page)).toBeVisible();
    const inDialog = dialog(page).getByTestId('shipped-pill');
    await expect(inDialog).toHaveCount(2);

    await inDialog.nth(1).click();
    await expect(dialog(page).getByText('Notes for v1.3.2.')).toBeVisible();
    await expect(dialog(page)).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(title).toBeFocused();
  });

  for (const theme of ['light', 'dark']) {
    for (const width of [390, 768, 1280]) {
      test(`clean of axe violations with a 44px hit area, ${theme} at ${width}px`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        await open(page);
        await setTheme(page, theme);
        await page.reload();
        await expect(pill(page)).toBeVisible();

        const box = await pill(page).boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
        if (width === 390) {
          // The pill's own box is shorter than a finger: its ::after pads the
          // hit area to 44px on a touch screen.
          const pad = await pill(page).evaluate(
            (el) => getComputedStyle(el, '::after').height,
          );
          expect(pad).toBe('44px');
        }
        let results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);

        await pill(page).click();
        await expect(dialog(page)).toBeVisible();
        results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});
