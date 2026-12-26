import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { OLD_ADDRESSES, USER_DOCS } from '../web/src/lib/help/docs-list';
import { test } from './server-fixture';

// The first two pages of the Merge group, read from the list the Help index
// is built from, so retiring or renaming a page never edits this spec.
const [mergeFirst, mergeSecond] = USER_DOCS.filter((d) => d.group === 'merge');
const mergeFirstPath = `/help/${mergeFirst.slug}`;
// A retired page keeps an address that points at its replacements, and that
// page needs the same checks as a written one.
const [oldAddress] = Object.keys(OLD_ADDRESSES);

// Help's pages are prerendered and drawn by the browser: routing without a
// session, client-side moves, what the network is asked for, anchor scrolling,
// computed sizes, reflow and axe all need one. The index's groups, the old
// addresses, the docs list, links and heading ids are pinned lower, in
// web/src/lib/help/docs-list.test.ts and docs.test.ts, and the server routes in
// internal/api/help_pages_test.go (#6852).

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const violations = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations;

const pageScrollsSideways = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );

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

  test('ends the index with a link to the full docs, in a new tab', async ({
    page,
  }) => {
    await page.goto('/help');
    const link = page
      .locator('.legal-body')
      .getByRole('link', { name: /full documentation/ });
    await expect(link).toHaveAttribute(
      'href',
      /^https:\/\/github\.com\/[^/]+\/forge-dashboard\/tree\/main\/docs$/,
    );
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link.locator('.sr-only')).toHaveText(' (opens in a new tab)');
    // It is the last thing in the text, below every page link.
    const last = await page.locator('.legal-body > :last-child a').count();
    expect(last).toBe(1);
    expect(await violations(page)).toEqual([]);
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

  // Computed values, so only a browser can prove the cascade lands them.
  for (const { width, h1, h2, h3 } of [
    { width: 1280, h1: '28px', h2: '21px', h3: '17.5px' },
    { width: 390, h1: '24px', h2: '19px', h3: '17px' },
  ]) {
    test(`reads at the text-page sizes at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/help/connect-an-ai-client');
      const style = (selector: string, ...props: string[]) =>
        page
          .locator(selector)
          .first()
          .evaluate(
            (el, names) =>
              names.map((n) => getComputedStyle(el).getPropertyValue(n)),
            props,
          );
      expect(await style('.legal-header h1', 'font-size')).toEqual([h1]);
      expect(await style('.legal-body h2', 'font-size')).toEqual([h2]);
      expect(await style('.legal-body h3', 'font-size')).toEqual([h3]);
      expect(
        await style('.legal-body', 'font-size', 'line-height', 'text-align'),
      ).toEqual(['16px', '25.6px', 'left']);
      expect(
        await style('.legal-body pre code', 'font-size', 'line-height'),
      ).toEqual(['14px', '21.7px']);
      // The tool table is on a page of its own.
      await page.goto('/help/what-an-ai-client-can-do');
      expect(await style('.legal-body table', 'font-size')).toEqual(['15px']);
      expect(await style('.legal-body td', 'padding')).toEqual(['9px 14px']);
    });
  }

  for (const width of [1280, 768, 390]) {
    for (const scheme of ['light', 'dark'] as const) {
      test(`is axe clean with no sideways page scroll at ${width}px, ${scheme}`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 844 });
        for (const path of [
          '/help',
          '/help/connect-github',
          '/help/why-a-repo-has-no-webhook',
          `/help/${mergeSecond.slug}`,
          mergeFirstPath,
          `/help/${oldAddress}`,
        ]) {
          await page.goto(path);
          await expect(page.locator('.legal-header h1')).toBeVisible();
          expect(await violations(page)).toEqual([]);
          expect(await pageScrollsSideways(page)).toBe(false);
        }
      });
    }
  }

  for (const width of [1280, 768, 390]) {
    test(`keeps a new-tab mark on the line of its link's last word at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      for (const path of [
        '/help/connect-an-ai-client',
        '/help/create-a-github-app-by-hand',
      ]) {
        await page.goto(path);
        const links = page.locator('.legal-body a:has(svg.external-icon)');
        expect(await links.count()).toBeGreaterThan(0);
        const strays = await links.evaluateAll((all) =>
          all.flatMap((a) => {
            const last = [...a.childNodes]
              .filter((n) => n.nodeType === 3)
              .at(-1);
            if (!last) return [];
            const text = document.createRange();
            text.selectNodeContents(last);
            const rects = [...text.getClientRects()];
            const end = rects.at(-1);
            const icon = a.querySelector('svg')?.getBoundingClientRect();
            if (!end || !icon) return [];
            return icon.top < end.top - 2 || icon.bottom > end.bottom + 2
              ? [a.textContent]
              : [];
          }),
        );
        expect(strays).toEqual([]);
        expect(await links.first().locator('.sr-only').textContent()).toBe(
          ' (opens in a new tab)',
        );
      }
    });
  }

  test('keeps "On this page" beside the text when wide, and in a bar under the title on a phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/help/connect-an-ai-client');
    const outline = page.getByRole('navigation', { name: 'On this page' });
    const text = await page.locator('.legal-body').boundingBox();
    const side = await outline.boundingBox();
    expect(side?.x).toBeGreaterThan((text?.x ?? 0) + (text?.width ?? 0));

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(outline).toBeHidden();
    await page.locator('summary', { hasText: 'On this page' }).click();
    await outline.getByRole('link', { name: 'The tools' }).click();
    await expect(page.locator('#the-tools')).toBeInViewport();
  });

  // WCAG 1.4.10 and 1.4.4: the widest tables scroll in their own box.
  for (const { name, width, zoom } of [
    { name: 'at 320px', width: 320, zoom: '100%' },
    { name: 'with text at 200%', width: 1280, zoom: '200%' },
  ]) {
    test(`reflows ${name}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto('/help/what-works-differently-on-each-forge');
      await page.evaluate((size) => {
        document.documentElement.style.fontSize = size;
      }, zoom);
      expect(await pageScrollsSideways(page)).toBe(false);
      const box = page.getByRole('region', { name: 'Table 1' });
      expect(await box.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
        true,
      );
      expect(await violations(page)).toEqual([]);
    });
  }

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

    test('says nothing matched, and Browse all pages brings the index back', async ({
      page,
    }) => {
      await open(page);
      await box(page).fill('zebra');
      await expect(page.getByRole('status')).toHaveText(
        'Nothing matched “zebra”.',
      );
      await results(page)
        .getByRole('link', { name: 'Browse all pages' })
        .click();
      await expect(box(page)).toHaveValue('');
      await expect(
        page.getByRole('link', { name: 'Sign in with a passkey' }),
      ).toBeVisible();
    });

    for (const width of [1280, 768, 390]) {
      for (const scheme of ['light', 'dark'] as const) {
        test(`is axe clean in each state, full width on a phone, at ${width}px, ${scheme}`, async ({
          page,
        }) => {
          await page.emulateMedia({ colorScheme: scheme });
          await page.setViewportSize({ width, height: 844 });
          await open(page);
          for (const query of ['', 'rebase', 'zebra']) {
            await box(page).fill(query);
            if (query) await expect(page.getByRole('status')).not.toBeEmpty();
            expect(await violations(page)).toEqual([]);
            expect(await pageScrollsSideways(page)).toBe(false);
          }
          if (width === 390) {
            const field = await box(page).boundingBox();
            const card = await page.locator('.legal-body').boundingBox();
            expect(field?.width).toBeGreaterThan((card?.width ?? 0) - 50);
          }
        });
      }
    }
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

    test('follows the system theme', async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.goto(mergeFirstPath);
      const shown = page.getByRole('img', { name: alt });
      await expect(shown).toHaveCount(1);
      await expect(shown).toHaveAttribute(
        'src',
        '/help/pictures/behind-main-dark.webp',
      );
    });

    test('follows the in-app theme over the system one', async ({ page }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.goto(mergeFirstPath);
      await page.evaluate(() =>
        document.documentElement.setAttribute('data-theme', 'light'),
      );
      await expect(page.getByRole('img', { name: alt })).toHaveAttribute(
        'src',
        '/help/pictures/behind-main.webp',
      );
      await page.evaluate(() =>
        document.documentElement.setAttribute('data-theme', 'dark'),
      );
      await page.emulateMedia({ colorScheme: 'light' });
      await expect(page.getByRole('img', { name: alt })).toHaveAttribute(
        'src',
        '/help/pictures/behind-main-dark.webp',
      );
    });
  });
});
