import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// An issue row in a milestone shows it as a dashed chip, cut with an ellipsis,
// whose full name is its accessible name and which opens in place on a click.

const LONG =
  'A milestone with a very long name that cannot fit on one line of a phone';

function issue(number: number, title: string, milestone: string | null) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://github.com/alrayyes/app/issues/${number}`,
    author: 'claude',
    milestone: milestone && {
      number: 1,
      title: milestone,
      state: 'open',
      dueOn: null,
      openCount: 1,
      closedCount: 0,
      url: 'https://github.com/alrayyes/app/milestone/1',
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
  };
}

const ISSUES = [
  issue(1, 'Short milestone', 'v2.0'),
  issue(2, 'Long milestone', LONG),
  issue(3, 'No milestone', null),
];

async function open(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([], ISSUES)),
    }),
  );
  await page.goto('/issues.html');
  await expect(page.locator('#issue-rows > .row')).toHaveCount(ISSUES.length);
}

const row = (page: Page, title: string) =>
  page.locator('#issue-rows > .row', { hasText: title });

test.describe('Issue row milestone chip', () => {
  test('a milestone is a chip named for it, and none draws no chip', async ({
    page,
  }) => {
    await open(page);
    await expect(
      row(page, 'Short milestone').getByRole('button', {
        name: 'Milestone: v2.0',
      }),
    ).toBeVisible();
    await expect(
      row(page, 'No milestone').locator('.milestone-chip'),
    ).toHaveCount(0);
  });

  test('a long name is cut, and a click shows all of it without opening the issue', async ({
    page,
  }) => {
    await open(page);
    const chip = row(page, 'Long milestone').locator('.milestone-chip');
    await expect(chip).toHaveAccessibleName(`Milestone: ${LONG}`);
    const name = chip.locator('.milestone-name');
    const cut = () => name.evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(await cut()).toBe(true);
    expect((await chip.boundingBox())?.width).toBeLessThanOrEqual(240);

    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    expect(await cut()).toBe(false);
    await expect(page.locator('dialog[open]')).toHaveCount(0);

    await chip.focus();
    await page.keyboard.press('Enter');
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
  });

  for (const width of [390, 768, 1280]) {
    for (const theme of ['light', 'dark'] as const) {
      test(`no violations or overflow at ${width}px in ${theme} mode`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width, height: 900 });
        await open(page);
        const chip = row(page, 'Long milestone').locator('.milestone-chip');
        if (width === 390) {
          expect((await chip.boundingBox())?.width).toBeLessThanOrEqual(200);
        }
        await chip.click();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth >
              document.documentElement.clientWidth,
          ),
        ).toBe(false);
      });
    }
  }
});
