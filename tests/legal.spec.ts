import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';

// What needs the real server and real navigation. How the pages are drawn is
// in web/src/routes/(app)/legal-pages-look.component.ts.
const PAGES = [
  { path: '/disclaimer.html', title: 'Disclaimer' },
  { path: '/privacy.html', title: 'Privacy' },
  { path: '/licence.html', title: 'Licence' },
];

test.describe('disclaimer and privacy pages', { tag: '@smoke' }, () => {
  // The assembled page: header, text and footer together.
  for (const { path, title } of PAGES) {
    test(`${path} is served with no sideways scroll at 320px with 400% text`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path.replace('.', '\\.')}$`));
      await expect(page.locator('.legal-header h1')).toHaveText(title);
      await page.addStyleTag({ content: 'html{font-size:400%}' });
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  // The way out of a legal page: a link named for where the visitor was.
  const back = (page: Page) => page.getByRole('link', { name: /^Back to/ });
  const footerLink = (page: Page, name: string) =>
    page.locator('footer a', { hasText: name });

  test('from the issues page the link reads Back to Issues, and keeps that across both legal pages', async ({
    page,
  }) => {
    await page.goto('/issues.html');
    await footerLink(page, 'Disclaimer').click();
    await expect(page).toHaveURL(/\/disclaimer\.html$/);
    await expect(back(page)).toHaveText('Back to Issues');
    await expect(back(page)).toHaveAttribute('href', '/issues.html');

    await footerLink(page, 'Privacy').click();
    await expect(page).toHaveURL(/\/privacy\.html$/);
    await expect(back(page)).toHaveText('Back to Issues');
    await expect(back(page)).toHaveAttribute('href', '/issues.html');

    await footerLink(page, 'Disclaimer').click();
    await expect(back(page)).toHaveAttribute('href', '/issues.html');

    // Behind this page is the other legal one, so the link follows its
    // address instead of going back.
    await back(page).click();
    await expect(page).toHaveURL(/\/issues\.html$/);
  });

  test('a plain click goes back in history when the page before is the one named', async ({
    page,
  }) => {
    await page.goto('/issues.html');
    await footerLink(page, 'Disclaimer').click();
    await expect(back(page)).toBeVisible();
    await page.evaluate(() => {
      const w = window as unknown as { backs: number };
      w.backs = 0;
      const real = history.back.bind(history);
      history.back = () => {
        w.backs++;
        real();
      };
    });

    await back(page).click();
    await expect(page).toHaveURL(/\/issues\.html$/);
    expect(
      await page.evaluate(() => (window as unknown as { backs: number }).backs),
    ).toBe(1);
  });

  test('a legal page opened in a new tab follows the link instead of going back', async ({
    page,
    context,
  }) => {
    await page.goto('/issues.html');
    const issues = page.url();
    // The opener is the referrer, but the new tab has no entry before it.
    const tab = await context.newPage();
    await tab.goto('/disclaimer.html', { referer: issues });
    await expect(back(tab)).toHaveText('Back to Issues');

    await back(tab).click();
    await expect(tab).toHaveURL(/\/issues\.html$/);
  });

  test('signed out, the link reads Back to sign in', async ({
    page,
    context,
  }) => {
    await context.clearCookies();
    for (const { path } of PAGES) {
      await page.goto(path);
      await expect(back(page)).toHaveText('Back to sign in');
      await expect(back(page)).toHaveAttribute('href', '/login.html');
    }
  });
});
