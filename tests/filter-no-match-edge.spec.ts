import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { draftFields } from './nav-counts-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #8336: a dashed edge says "nothing matches with the other filters" and
// nothing else. Show drafts off with drafts to show is solid like any
// unselected pill, and a dashed choice says why on the page, not only in a
// tooltip. Dummy data only.

function makePR(number: number, draft: boolean) {
  return {
    forge: 'github',
    kind: 'regular',
    repo: 'acme/app',
    number,
    title: `Change ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
  };
}

const READY = [makePR(1, false), makePR(2, false), makePR(3, false)];

async function open(page: Page, width: number, hiddenDrafts: number) {
  await page.setViewportSize({ width, height: 800 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard(READY),
        hiddenDrafts,
        ...draftFields({ pullRequests: hiddenDrafts, releases: 0, bots: 0 }),
      }),
    }),
  );
  await page.goto('/pull-requests.html');
}

// The toggle is drawn in the bar on a desktop and in the Filters sheet on a
// phone; the bar's copy is the one measured at every width.
const toggle = (page: Page) => page.locator('#show-drafts-toggle');

test.describe('dashed means no match (#8336)', () => {
  for (const width of [390, 768, 1280]) {
    test(`Show drafts is solid while off with drafts to show, at ${width}px`, async ({
      page,
    }) => {
      await open(page, width, 2);
      const button = toggle(page);
      await expect(button).toHaveAttribute('aria-pressed', 'false');
      await expect(button).not.toHaveAttribute('data-no-match', 'true');
      expect(
        await button.evaluate((el) => getComputedStyle(el).borderTopStyle),
      ).toBe('solid');
    });

    test(`Show drafts is dashed when there is no draft, and says why on hover, at ${width}px`, async ({
      page,
    }) => {
      await open(page, width, 0);
      const button = toggle(page);
      await expect(button).toHaveAttribute('data-no-match', 'true');
      const style = (pseudo: string) =>
        button.evaluate((el, p) => getComputedStyle(el, p).content, pseudo);
      expect(
        await button.evaluate((el) => getComputedStyle(el).borderTopStyle),
      ).toBe('dashed');
      expect(await style('::before')).toBe('none');
      // The toggle sits in the Filters sheet on a phone, which has no hover.
      if (width >= 768) {
        await button.hover();
        expect(await style('::before')).toContain(
          'Nothing matches with the other filters',
        );
        await page.mouse.move(0, 0);
        expect(await style('::before')).toBe('none');
      }
    });
  }

  test('a disabled Clear filters keeps a border that reads, in both themes', async ({
    page,
  }) => {
    await open(page, 1280, 0);
    const clear = page.locator('.clear-filters').first();
    await expect(clear).toBeDisabled();
    for (const theme of ['light', 'dark']) {
      await page.evaluate(
        (t) => document.documentElement.setAttribute('data-theme', t),
        theme,
      );
      const [border, control] = await clear.evaluate((el) => {
        const probe = document.createElement('i');
        probe.style.color = 'var(--control-border)';
        document.body.append(probe);
        const token = getComputedStyle(probe).color;
        probe.remove();
        return [getComputedStyle(el).borderTopColor, token];
      });
      expect(border).toBe(control);
    }
  });

  for (const width of [390, 768, 1280]) {
    test(`has no axe violations with a dashed choice in view, at ${width}px`, async ({
      page,
    }) => {
      await open(page, width, 0);
      for (const theme of ['light', 'dark']) {
        await page.evaluate(
          (t) => document.documentElement.setAttribute('data-theme', t),
          theme,
        );
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations, theme).toEqual([]);
      }
    });
  }
});
