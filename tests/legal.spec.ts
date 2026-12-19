import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const PAGES = [
  { path: '/disclaimer.html', title: 'Disclaimer' },
  { path: '/privacy.html', title: 'Privacy' },
  { path: '/licence.html', title: 'Licence' },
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
  // prove the cascade lands them; the token values and that the shell uses
  // them are pinned in web/src/text-page.test.ts.
  const SCALE = [
    { width: 1280, h1: '28px', h2: '21px' },
    { width: 768, h1: '28px', h2: '21px' },
    { width: 390, h1: '24px', h2: '19px' },
  ];
  for (const { path } of PAGES) {
    for (const { width, h1, h2 } of SCALE) {
      for (const scheme of ['light', 'dark'] as const) {
        test(`${path} reads at 16px, left-aligned, headings ${h1}/${h2}, with a Last updated date, axe clean at ${width}px, ${scheme}`, async ({
          page,
        }) => {
          await page.emulateMedia({ colorScheme: scheme });
          await page.setViewportSize({ width, height: 900 });
          await page.goto(path);
          await expect(page.locator('.legal-header .updated')).toContainText(
            /Last updated \d{4}-\d{2}-\d{2}/,
          );
          const m = await page.locator('.legal-body').evaluate((el) => {
            const cs = getComputedStyle(el);
            const size = (q: string) =>
              getComputedStyle(
                (el.closest('.legal-wrap') as Element).querySelector(
                  q,
                ) as Element,
              ).fontSize;
            // The cap, measured: a probe 68ch wide in the card's own font.
            const probe = document.createElement('div');
            probe.style.width = '68ch';
            el.appendChild(probe);
            const measure = probe.getBoundingClientRect().width;
            probe.remove();
            const pad =
              parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
            return {
              font: cs.fontSize,
              line: parseFloat(cs.lineHeight) / parseFloat(cs.fontSize),
              align: cs.textAlign,
              h1: size('h1'),
              h2: size('h2'),
              text: el.getBoundingClientRect().width - pad,
              measure,
            };
          });
          expect(m.font).toBe('16px');
          expect(m.line).toBeCloseTo(1.6, 2);
          expect(m.align).toBe('left');
          expect(m.h1).toBe(h1);
          expect(m.h2).toBe(h2);
          // Wide screens hit the cap exactly; a phone is narrower than it.
          if (width >= 768) expect(m.text).toBeCloseTo(m.measure, 0);
          else expect(m.text).toBeLessThanOrEqual(m.measure);
          const axe = await new AxeBuilder({ page })
            .withTags(AXE_TAGS)
            .analyze();
          expect(axe.violations).toEqual([]);
        });
      }
    }

    // Raising the root font size (#3398) must not push a page sideways. A
    // long link or code word used to overflow once the body grew to 16px. The
    // h1 sits outside the card, so at 400% it needs the wrap too (#6957).
    for (const zoom of [200, 300, 400]) {
      test(`${path} has no sideways scroll at 320px with ${zoom}% text`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 320, height: 640 });
        await page.goto(path);
        await page.addStyleTag({ content: `html{font-size:${zoom}%}` });
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      });
    }
  }

  // #1109: Svelte trims whitespace around {#if} blocks, which ran the
  // separators into the words before them ("dev build· Disclaimer· Privacy").
  test('the footer separates its items with a space on each side', async ({
    page,
  }) => {
    // Signed in, so the footer has a version to separate.
    await page.goto('/privacy.html');
    // The version label arrives after the footer does (#7195), so poll.
    // A separator and its link are joined by a no-break space, so they never
    // split across two lines; it reads as a space.
    await expect
      .poll(() =>
        page
          .locator('footer')
          .evaluate((el) =>
            (el as HTMLElement).innerText.replace(/\u00a0/g, ' '),
          ),
      )
      .toContain('dev build · Help · Disclaimer · Privacy');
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

  test('disclaimer opens the licence on the board, privacy links to the webhooks Help page', async ({
    page,
  }) => {
    await page.goto('/disclaimer.html');
    await expect(page.locator('.legal-body a[href*="github.com"]')).toHaveCount(
      0,
    );
    await page.getByRole('link', { name: 'AGPL-3.0' }).click();
    await expect(page).toHaveURL(/\/licence\.html$/);
    await expect(page.locator('.legal-body pre')).toContainText(
      'GNU AFFERO GENERAL PUBLIC LICENSE',
    );

    await page.goto('/privacy.html');
    await expect(
      page.locator(
        'a[href="/help/how-the-dashboard-looks-after-its-webhooks"]',
      ),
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
