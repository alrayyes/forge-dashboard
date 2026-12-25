import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #1335: every pull request row says how many review comments it has and how
// many review threads are still open. The server counts them (`reviewComments`,
// `unresolvedThreads`, #1360); the page only reads them. Zero draws nothing,
// and a forge that can't say which threads are open (`unresolvedThreads`
// null, Forgejo) shows the count without the amber state.
// https://github.com/alrayyes/forge-dashboard/issues/1335

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
    allowedActions: [{ action: 'merge' }, { action: 'close' }],
    reviewComments: 0,
    unresolvedThreads: 0,
    ...overrides,
  };
}

const PRS = [
  makePR(7, { title: 'None', reviewComments: 0, unresolvedThreads: 0 }),
  makePR(6, { title: 'Resolved', reviewComments: 7, unresolvedThreads: 0 }),
  makePR(5, {
    title: 'Open',
    reviewComments: 7,
    unresolvedThreads: 2,
    lastCommentAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
  }),
  makePR(4, { title: 'Busy', reviewComments: 128, unresolvedThreads: 24 }),
  makePR(3, {
    title: 'Forgejo',
    forge: 'forgejo',
    repo: 'ryan/infra',
    url: 'https://git.example.com/ryan/infra/pulls/3',
    reviewComments: 4,
    unresolvedThreads: null,
  }),
  makePR(2, { title: 'Old server', reviewComments: undefined }),
  makePR(1, { title: 'Single', reviewComments: 1, unresolvedThreads: 1 }),
  makePR(10, {
    title: 'Mixed',
    reviewComments: 1,
    conversationComments: 2,
    unresolvedThreads: 0,
  }),
  makePR(11, {
    title: 'Talk only',
    reviewComments: 0,
    conversationComments: 2,
    unresolvedThreads: 0,
  }),
];

async function open(page: Page, scheme: 'light' | 'dark' = 'light') {
  await page.emulateMedia({ colorScheme: scheme });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          pullRequests: PRS,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(PRS.length);
}

const row = (page: Page, title: string) =>
  page.locator('#pr-rows > .row').filter({
    has: page.locator('.title-text', { hasText: new RegExp(`\\d ${title}$`) }),
  });
const pill = (page: Page, title: string) =>
  row(page, title).locator('.review-pill');
const shown = (page: Page, title: string) =>
  pill(page, title).locator('.review-pill-text');

test.describe('the review comments pill (#1335)', () => {
  test('draws nothing at zero comments, and nothing when the server sends no count', async ({
    page,
  }) => {
    await open(page);

    await expect(pill(page, 'None')).toHaveCount(0);
    await expect(pill(page, 'Old server')).toHaveCount(0);
    await expect(page.locator('#pr-rows')).not.toContainText(/\b0 review/);
  });

  test('every thread resolved is a quiet pill with the count, named for what it counts', async ({
    page,
  }) => {
    await open(page);

    const p = pill(page, 'Resolved');
    await expect(shown(page, 'Resolved')).toHaveText('7');
    await expect(p).toHaveAccessibleName('7 review comments');
    await expect(p).not.toHaveClass(/\bopen\b/);
    await expect(p.locator('.dot')).toHaveCount(0);
  });

  test('open threads outline it, with an amber dot and the open count (#5892)', async ({
    page,
  }) => {
    await open(page);

    const p = pill(page, 'Open');
    await expect(shown(page, 'Open')).toHaveText('2 open');
    await expect(p).toHaveAccessibleName(
      '7 review comments, 2 unresolved threads',
    );
    await expect(p).toHaveClass(/\bopen\b/);
    await expect(p.locator('.dot')).toHaveCount(1);
    const look = (title: string) =>
      pill(page, title).evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          bg: cs.backgroundColor,
          border: cs.borderTopColor,
          width: cs.borderTopWidth,
        };
      });
    // Open: outlined, no fill. Resolved: neither fill nor visible border.
    const open_ = await look('Open');
    const quiet = await look('Resolved');
    expect(open_.bg).toBe('rgba(0, 0, 0, 0)');
    expect(open_.width).toBe('1px');
    expect(open_.border).not.toBe('rgba(0, 0, 0, 0)');
    expect(quiet.bg).toBe('rgba(0, 0, 0, 0)');
    expect(quiet.border).toBe('rgba(0, 0, 0, 0)');
  });

  test('the text is the chip text size, with the filter pills icon and dot (#8473)', async ({
    page,
  }) => {
    await open(page);

    const size = (title: string) =>
      pill(page, title).evaluate((el) => ({
        font: getComputedStyle(el).fontSize,
        icon: el.querySelector('svg')?.getBoundingClientRect().width,
        dot: el.querySelector('.dot')?.getBoundingClientRect().width,
      }));
    expect(await size('Open')).toEqual({ font: '12px', icon: 14, dot: 8 });
    expect((await size('Resolved')).font).toBe('12px');
  });

  test('the pill is 24px drawn on desktop (#8473)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page);

    for (const title of ['Open', 'Resolved']) {
      const box = await pill(page, title).boundingBox();
      expect(box?.height).toBe(24);
    }
  });

  test('a lone comment and a lone open thread read in the singular', async ({
    page,
  }) => {
    await open(page);

    await expect(pill(page, 'Single')).toHaveAccessibleName(
      '1 review comment, 1 unresolved thread',
    );
  });

  test('conversation comments count with the review comments, under the plain word (#1953)', async ({
    page,
  }) => {
    await open(page);

    await expect(shown(page, 'Mixed')).toHaveText('3');
    await expect(pill(page, 'Mixed')).toHaveAccessibleName('3 comments');
  });

  test('a pull request with only conversation comments shows them (#1953)', async ({
    page,
  }) => {
    await open(page);

    await expect(shown(page, 'Talk only')).toHaveText('2');
    await expect(pill(page, 'Talk only')).toHaveAccessibleName('2 comments');
  });

  test('a forge that cannot say which threads are open shows the count and no amber', async ({
    page,
  }) => {
    await open(page);

    const p = pill(page, 'Forgejo');
    await expect(shown(page, 'Forgejo')).toHaveText('4');
    await expect(p).toHaveAccessibleName('4 review comments');
    await expect(p).not.toHaveClass(/\bopen\b/);
  });

  // https://github.com/alrayyes/forge-dashboard/issues/3744
  test('opens the pull request dialog in place, not the forge, and focus returns to the pill', async ({
    page,
  }) => {
    await open(page);

    for (const title of ['Open', 'Forgejo', 'Talk only']) {
      const p = pill(page, title);
      await expect(p).toHaveJSProperty('tagName', 'BUTTON');
      await expect(p).not.toHaveAttribute('href', /.*/);
    }

    const github = pill(page, 'Open');
    await github.focus();
    const url = page.url();
    await github.click();
    const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('#5');
    expect(page.url()).toBe(url);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(github).toBeFocused();
    await expect(github).not.toHaveCSS('outline-style', 'none');
  });

  test('128 comments and 24 open stay on one line without breaking the row', async ({
    page,
  }) => {
    await open(page);

    const p = pill(page, 'Busy');
    await expect(shown(page, 'Busy')).toHaveText('24 open');
    // One client rect per line box of the visible text.
    const lines = await shown(page, 'Busy').evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    });
    expect(lines).toBe(1);
    await expect(p).toBeVisible();
  });

  test(`has no axe-core violations in both themes, at 1280 and 390`, async ({
    page,
  }) => {
    for (const [scheme, width] of [
      ['light', 1280],
      ['dark', 1280],
      ['light', 390],
      ['dark', 390],
    ] as const) {
      await test.step(`${scheme} ${width}`, async () => {
        await page.setViewportSize({ width, height: 800 });
        await open(page, scheme);

        await expect(pill(page, 'Open')).toBeVisible();
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();

        expect(results.violations).toEqual([]);
      });
    }
  });

  test('on a 360px phone the pill is a 24px pill with a 44px target, inside the card, with no axe violations', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page);

    const p = pill(page, 'Busy');
    await expect(p).toBeVisible();
    await p.scrollIntoViewIfNeeded();
    const box = await p.boundingBox();
    // Drawn 24px; an ::after reaches the 44px target (#8473).
    expect(box?.height).toBe(24);
    const cx = (box?.x ?? 0) + (box?.width ?? 0) / 2;
    for (const dy of [-9, 24 + 9]) {
      const hit = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.className ?? '',
        [cx, (box?.y ?? 0) + dy],
      );
      expect(String(hit)).toContain('review-pill');
    }
    const card = await row(page, 'Busy').boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
      (card?.x ?? 0) + (card?.width ?? 0) + 1,
    );

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});

// #4539: the pill's tip says when the newest comment was written, from
// `lastCommentAt`. The visible pill and its name don't change, and no comment
// text is involved. Hover shows the native title; keyboard focus shows the tip.
async function focusByKeyboard(page: Page, target: Locator) {
  await target.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(target).toBeFocused();
}

const tipOf = (page: Page, title: string) =>
  row(page, title).locator('[role="tooltip"]');

test.describe('the comment pill says when the latest comment was written (#4539)', () => {
  test('hover and keyboard focus show the count, then the age, and the description carries it', async ({
    page,
  }) => {
    await open(page);

    const p = pill(page, 'Open');
    const text = '7 review comments, 2 open threads. Last comment 2 hours ago.';
    await expect(p).toHaveAttribute('title', text);
    await expect(tipOf(page, 'Open')).toBeHidden();
    await focusByKeyboard(page, p);
    await expect(tipOf(page, 'Open')).toBeVisible();
    await expect(tipOf(page, 'Open')).toHaveText(text);
    await expect(p).toHaveAccessibleDescription(text);
    // The visible pill and its name are as they were.
    await expect(shown(page, 'Open')).toHaveText('2 open');
    await expect(p).toHaveAccessibleName(
      '7 review comments, 2 unresolved threads',
    );
  });

  test('without a time the tip is the count alone, with no empty or undefined part', async ({
    page,
  }) => {
    await open(page);

    const p = pill(page, 'Forgejo');
    await expect(p).toHaveAttribute('title', '4 review comments.');
    await focusByKeyboard(page, p);
    await expect(tipOf(page, 'Forgejo')).toHaveText('4 review comments.');
    await expect(row(page, 'Forgejo')).not.toContainText(/undefined|null/);
    await expect(p).toHaveAccessibleDescription('4 review comments.');
  });

  test('Escape hides the tip and keeps focus on the pill', async ({ page }) => {
    await open(page);

    const p = pill(page, 'Open');
    await focusByKeyboard(page, p);
    await expect(tipOf(page, 'Open')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tipOf(page, 'Open')).toBeHidden();
    await expect(p).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  for (const width of [360, 390, 1280]) {
    test(`at ${width}px the tip fits the viewport and has no axe violations in both themes`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const scheme of ['light', 'dark'] as const) {
        await test.step(scheme, async () => {
          await open(page, scheme);
          const p = pill(page, 'Open');
          await focusByKeyboard(page, p);
          const tip = tipOf(page, 'Open');
          await expect(tip).toBeVisible();
          const box = await tip.boundingBox();
          expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
          expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);

          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(results.violations).toEqual([]);
        });
      }
    });
  }
});
