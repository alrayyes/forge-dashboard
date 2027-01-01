import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { USER_DOCS } from '../web/src/lib/help/docs-list';
import { test } from './server-fixture';

// The first two pages of the Merge group, read from the list the Help index
// is built from, so retiring or renaming a page never edits this spec.
const [mergeFirst, mergeSecond] = USER_DOCS.filter((d) => d.group === 'merge');
const mergeFirstPath = `/help/${mergeFirst.slug}`;
// Help's pages are prerendered and drawn by the browser: routing without a
// session, client-side moves, what the network is asked for, anchor scrolling
// and a picture the server sends all need one. How the pages are drawn is in
// web/src/routes/(app)/help/help-pages-look.component.ts. The index's groups, the old
// addresses, the docs list, links and heading ids are pinned lower, in
// web/src/lib/help/docs-list.test.ts and docs.test.ts, and the server routes in
// internal/api/help_pages_test.go (#6852).

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations;

test.describe('help', { tag: '@smoke' }, () => {
  test('is read without a session and without leaving the server', async ({
    page,
    baseURL,
  }) => {
    const elsewhere: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).origin !== new URL(baseURL ?? '').origin) {
        elsewhere.push(request.url());
      }
    });
    await page.context().clearCookies();

    await page.goto('/help');
    await expect(page.locator('.legal-header h1')).toHaveText('Help');
    await page
      .getByRole('link', { name: /^Why a repo has no webhook/ })
      .click();
    await expect(page).toHaveURL(/\/help\/why-a-repo-has-no-webhook$/);

    // A link between docs opens in Help, in the same tab.
    await page.goto(`/help/${mergeSecond.slug}`);
    await page
      .locator('.legal-body')
      .getByRole('link', { name: mergeFirst.title })
      .first()
      .click();
    await expect(page.locator('.legal-header h1')).toHaveText(mergeFirst.title);
    await expect(page).toHaveURL(new RegExp(`/help/${mergeFirst.slug}`));

    // A page in a group ends with a link to the next one.
    await page.goto(mergeFirstPath);
    await page.getByRole('link', { name: /^Next:/ }).click();
    await expect(page.locator('.legal-header h1')).toHaveText(
      mergeSecond.title,
    );
    await page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Help' })
      .click();
    await expect(page).toHaveURL(/\/help$/);
    expect(elsewhere).toEqual([]);
  });

  test('opens at the heading its address names, with code coloured', async ({
    page,
  }) => {
    await page.goto('/help/connect-an-ai-client#the-tools');
    await expect(page.locator('#the-tools')).toBeInViewport();
    await expect(
      page.locator('.legal-body code[data-highlighted]').first(),
    ).toBeAttached();
  });

  test('opens a heading from the "On this page" bar on a phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/help/connect-an-ai-client');
    const outline = page.getByRole('navigation', { name: 'On this page' });
    await page.locator('summary', { hasText: 'On this page' }).click();
    await outline.getByRole('link', { name: 'The tools' }).click();
    await expect(page.locator('#the-tools')).toBeInViewport();
  });

  // Search (#6855). The records ship in the app, so the index is searched
  // in the browser with the network gone.
  test.describe('search', () => {
    const box = (page: Page) =>
      page.getByRole('textbox', { name: 'Search help' });
    const results = (page: Page) => page.locator('#help-results');

    async function open(page: Page) {
      await page.goto('/help');
      await page.waitForLoadState('networkidle');
    }

    test('takes "/", lists matching sections and opens the heading', async ({
      page,
    }) => {
      await open(page);
      // The key only works once the page has hydrated, so press until it does.
      await expect(async () => {
        await page.locator('body').press('/');
        await expect(box(page)).toBeFocused({ timeout: 300 });
      }).toPass();

      await box(page).fill('rebase');
      await expect(page.getByRole('status')).toHaveText(/\d+ pages? match/);
      const link = results(page).locator('ul.sections a[href*="#"]').first();
      await expect(link.locator('xpath=following::mark[1]')).toBeAttached();
      const href = (await link.getAttribute('href')) ?? '';
      await link.click();
      await expect(page).toHaveURL(new RegExp(href.replace('#', '#')));
      await expect(page.locator(`#${href.split('#')[1]}`)).toBeInViewport();
    });

    test('works with the network gone', async ({ page, context }) => {
      await open(page);
      await context.setOffline(true);
      await box(page).fill('passkey');
      await expect(results(page).getByRole('link').first()).toBeVisible();
      await expect(page.getByRole('status')).toHaveText(/\d+ pages? match/);
    });
  });

  test.describe('a page with pictures', () => {
    const alt = 'A behind row with its Update branch button';

    test('shows the light picture, with alt text, and no violations', async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: 'light' });
      await page.goto(mergeFirstPath);
      const light = page.getByRole('img', { name: alt });
      await expect(light).toBeVisible();
      await expect(light).toHaveAttribute(
        'src',
        '/help/pictures/behind-main.webp',
      );
      // It decoded, so the server sent a real picture.
      expect(
        await light.evaluate((i: HTMLImageElement) => i.naturalWidth),
      ).toBeGreaterThan(0);
      expect(await violations(page)).toEqual([]);
    });
  });
});
