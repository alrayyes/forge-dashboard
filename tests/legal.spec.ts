import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const PAGES = [
  { path: '/disclaimer.html', title: 'Disclaimer' },
  { path: '/privacy.html', title: 'Privacy' },
];

test.describe('disclaimer and privacy pages', { tag: '@smoke' }, () => {
  for (const { path, title } of PAGES) {
    test(`${path} is reachable without a session and has no axe-core violations or horizontal scroll at desktop and phone width`, async ({
      page,
    }) => {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path.replace('.', '\\.')}$`));
      await expect(page.locator('.legal-header h1')).toHaveText(title);

      const desktop = await new AxeBuilder({ page })
        .withTags(AXE_TAGS)
        .analyze();
      expect(desktop.violations).toEqual([]);

      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      const phone = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(phone.violations).toEqual([]);

      const scrollWidth = await page.evaluate(
        () => document.documentElement.scrollWidth,
      );
      const clientWidth = await page.evaluate(
        () => document.documentElement.clientWidth,
      );
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
    });
  }

  // #6166: sizes and the measure are computed values, so only a browser can
  // prove the cascade lands them; the token values are pinned in
  // web/src/text-page.test.ts.
  for (const { path } of PAGES) {
    test(`${path} reads at 16px, about 68 characters wide, with a Last updated date, axe clean in dark`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(path);
      await expect(page.locator('.legal-header .updated')).toContainText(
        /Last updated \d{4}-\d{2}-\d{2}/,
      );
      const body = await page.locator('.legal-body').evaluate((el) => {
        const cs = getComputedStyle(el);
        const h2 = getComputedStyle(el.querySelector('h2') as Element);
        return {
          font: cs.fontSize,
          line: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize),
          h2: h2.fontSize,
          width: el.getBoundingClientRect().width,
        };
      });
      expect(body.font).toBe('16px');
      expect(body.line).toBeCloseTo(1.6, 2);
      expect(body.h2).toBe('21px');
      expect(body.width).toBeLessThanOrEqual(68 * 10 + 60);
      const dark = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      expect(dark.violations).toEqual([]);
      for (const width of [390, 768]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      }
    });
  }

  // #1109: Svelte trims whitespace around {#if} blocks, which ran the
  // separators into the words before them ("dev build· Disclaimer· Privacy").
  test('the footer separates its items with a space on each side', async ({
    page,
  }) => {
    // Signed in, so the footer has a version to separate.
    await page.goto('/privacy.html');
    // A separator and its link are joined by a no-break space, so they never
    // split across two lines; it reads as a space.
    const text = await page
      .locator('footer')
      .evaluate((el) => (el as HTMLElement).innerText.replace(/\u00a0/g, ' '));
    expect(text).toContain('dev build · Disclaimer · Privacy');
  });

  // The owner decided (#1679) that the footer keeps the link to the page
  // you're on and marks it current, instead of dropping it.
  test('the footer keeps both links on each page and marks the current one', async ({
    page,
    context,
  }) => {
    await context.clearCookies();
    await page.goto('/login.html');

    const disclaimerLink = page.locator('footer a', { hasText: 'Disclaimer' });
    const privacyLink = page.locator('footer a', { hasText: 'Privacy' });
    await expect(disclaimerLink).toBeVisible();
    await expect(privacyLink).toBeVisible();
    await expect(disclaimerLink).not.toHaveAttribute('aria-current', 'page');

    await disclaimerLink.click();
    await expect(page).toHaveURL(/\/disclaimer\.html$/);
    await expect(disclaimerLink).toHaveAttribute('aria-current', 'page');
    await expect(privacyLink).toBeVisible();
    await expect(privacyLink).not.toHaveAttribute('aria-current', 'page');

    await privacyLink.click();
    await expect(page).toHaveURL(/\/privacy\.html$/);
    await expect(privacyLink).toHaveAttribute('aria-current', 'page');
    await expect(disclaimerLink).toBeVisible();
    await expect(disclaimerLink).not.toHaveAttribute('aria-current', 'page');
  });

  test('disclaimer links to the licence, privacy names the webhook credentials doc', async ({
    page,
  }) => {
    await page.goto('/disclaimer.html');
    await expect(page.locator('a[href*="LICENSE"]').first()).toBeVisible();

    await page.goto('/privacy.html');
    await expect(
      page.locator('a[href*="docs/webhooks.md"]').first(),
    ).toBeVisible();
  });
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

  test('after the other legal page the link follows its address instead of going back', async ({
    page,
  }) => {
    await page.goto('/issues.html');
    await footerLink(page, 'Disclaimer').click();
    await footerLink(page, 'Privacy').click();
    await expect(back(page)).toHaveText('Back to Issues');

    await back(page).click();
    await expect(page).toHaveURL(/\/issues\.html$/);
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

  test('opened directly, or from another site, it reads Back to Forge Board', async ({
    page,
  }) => {
    await page.goto('/privacy.html');
    await expect(back(page)).toHaveText('Back to Forge Board');
    await expect(back(page)).toHaveAttribute('href', '/');

    await page.goto('/disclaimer.html', {
      referer: 'https://elsewhere.example/issues.html',
    });
    await expect(back(page)).toHaveText('Back to Forge Board');
    await expect(back(page)).toHaveAttribute('href', '/');
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const { width, height } of [
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1280, height: 800 },
    ]) {
      test(`the link is a 44px target and passes axe at ${width}px, ${scheme}`, async ({
        page,
        context,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height });
        for (const signedOut of [false, true]) {
          if (signedOut) await context.clearCookies();
          await page.goto('/disclaimer.html');
          await expect(back(page)).toBeVisible();
          const box = await back(page).boundingBox();
          expect(box?.height).toBeGreaterThanOrEqual(44);

          // Reachable by Tab, past whatever the header holds.
          for (let i = 0; i < 12; i++) {
            if (
              await back(page).evaluate((el) => el === document.activeElement)
            )
              break;
            await page.keyboard.press('Tab');
          }
          await expect(back(page)).toBeFocused();

          const results = await new AxeBuilder({ page })
            .withTags(AXE_TAGS)
            .analyze();
          expect(results.violations).toEqual([]);
        }
      });
    }
  }
});
