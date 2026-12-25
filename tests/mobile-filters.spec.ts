import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { pickedValues, togglePicks } from './label-filter-helper';
import { test } from './server-fixture';
import { settle } from './settle-helper';

// #828: on a phone the filters take a small part of the screen. Closed, the
// bar is one search row and one scrolling row of quick filters, with the
// active filters as removable chips; the rest lives in a bottom sheet (a
// <dialog>). Filters apply as you change them and the sheet's "Show N
// results" button says what you'd see, so a refresh can't disturb an edit.

function makePR(number: number, repo: string, author: string, ci = 'success') {
  return {
    forge: repo.startsWith('homelab/') ? 'forgejo' : 'github',
    repo,
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author,
    draft: false,
    ci,
    // Two labels, so the Label filter has a choice and stays in the bar.
    labels: [{ name: number % 2 ? 'bug' : 'docs', color: 'ededed' }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'blocked',
    behind: false,
  };
}

const PRS = [
  makePR(1, 'alrayyes/one', 'ryan'),
  makePR(2, 'alrayyes/two', 'claude'),
  makePR(3, 'alrayyes/two', 'ryan'),
  makePR(4, 'homelab/three', 'claude'),
  // One failing, so the Failing CI pill is offered (#1427).
  makePR(5, 'homelab/three', 'ryan', 'failure'),
];

function snapshot() {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github', { repoCount: 2 }), forgeHealth('forgejo')],
    pullRequests: PRS,
    issues: [],
    repos: [],
    hiddenDrafts: 0,
  });
}

async function open(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await page.addInitScript(() => {
    const w = window as unknown as {
      __streams: EventSource[];
      EventSource: typeof EventSource;
    };
    w.__streams = [];
    const Real = w.EventSource;
    w.EventSource = class extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        w.__streams.push(this);
      }
    };
  });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot()),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(5);
}

const filtersButton = (page: Page) =>
  page.getByRole('button', { name: /^Filters/ });
const sheet = (page: Page) => page.locator('dialog#filter-sheet');

for (const size of [
  { width: 390, height: 844 },
  { width: 360, height: 740 },
]) {
  test.describe(`mobile filters at ${size.width}x${size.height} (#828)`, () => {
    test.beforeEach(async ({ page }) => {
      await open(page, size);
    });

    test('the first pull request row is on the first screen and the closed filter area is small', async ({
      page,
    }) => {
      const first = await page.locator('#pr-rows > .row').first().boundingBox();
      expect(first).not.toBeNull();
      // Visible without scrolling: its top is well inside the viewport.
      expect(first?.y ?? 9999).toBeLessThan(size.height - 60);

      // Three lines: the search box, Sort and Group (#5896), then Filters and
      // Clear filters. Two pixels of slack, so a wrapped or stretched line
      // fails. At 360px Group goes under Sort, so that width gets one more.
      const bar = await page.locator('.filter-bar').boundingBox();
      expect(bar?.height ?? 9999).toBeLessThanOrEqual(
        size.width >= 390 ? 171 : 223,
      );
    });

    test('closed, it is a search row and the Filters button, with no pill groups in the bar (#3734)', async ({
      page,
    }) => {
      const bar = page.locator('.filter-bar');
      await expect(
        bar.getByRole('combobox', { name: 'Filter by title' }),
      ).toBeVisible();
      await expect(filtersButton(page)).toBeVisible();
      await expect(filtersButton(page)).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      await expect(
        page
          .locator('.filter-bar .quick-pills')
          .getByRole('radio', { name: 'GitHub' }),
      ).toBeHidden();
      await expect(
        page
          .locator('.filter-bar .quick-pills')
          .getByRole('radio', { name: 'Failing' }),
      ).toBeHidden();
    });

    test('the sheet holds the labelled groups, and the button counts the active ones (#3734)', async ({
      page,
    }) => {
      await filtersButton(page).click();
      for (const label of ['Forge', 'CI']) {
        await expect(
          sheet(page).getByRole('radiogroup', { name: label, exact: true }),
        ).toBeVisible();
      }
      await sheet(page)
        .locator('.sheet-pills[data-group="forge"]')
        .getByRole('radio', { name: 'Forgejo' })
        .click();
      await sheet(page)
        .locator('.sheet-pills[data-group="ci"]')
        .getByRole('radio', { name: 'Failing' })
        .click();
      await page.keyboard.press('Escape');
      await expect(filtersButton(page)).toHaveText(/Filters \(2\)/);
    });

    test('Filters opens a bottom sheet with the other controls, and Escape closes it and returns focus', async ({
      page,
    }) => {
      await filtersButton(page).click();

      await expect(sheet(page)).toBeVisible();
      await expect(filtersButton(page)).toHaveAttribute(
        'aria-expanded',
        'true',
      );
      for (const name of [
        'Filter by repo',
        'Filter by author',
        'Filter by label',
        'Filter by created',
        'Filter by updated',
      ]) {
        await expect(sheet(page).getByLabel(name)).toBeVisible();
      }
      await expect(
        sheet(page).getByRole('radio', { name: 'GitHub' }),
      ).toBeVisible();
      await expect(
        sheet(page).getByRole('button', { name: /^Show \d+ results?$/ }),
      ).toBeVisible();
      await expect(
        sheet(page).getByRole('button', { name: 'Clear filters' }),
      ).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(sheet(page)).toBeHidden();
      await expect(filtersButton(page)).toBeFocused();
      await expect(filtersButton(page)).toHaveAttribute(
        'aria-expanded',
        'false',
      );
    });

    test('changing a filter in the sheet narrows the results and updates the count and the button', async ({
      page,
    }) => {
      await filtersButton(page).click();
      await togglePicks(page, 'repo', 'github:alrayyes/two');

      await expect(
        sheet(page).getByRole('button', { name: 'Show 2 results' }),
      ).toBeVisible();
      await sheet(page).getByRole('button', { name: 'Show 2 results' }).click();
      await expect(sheet(page)).toBeHidden();
      await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
      await expect(filtersButton(page)).toHaveText(/Filters \(1\)/);
      await expect(filtersButton(page)).toBeFocused();
    });

    test('an active filter shows as a removable chip with a 44px target, without opening the sheet', async ({
      page,
    }) => {
      await filtersButton(page).click();
      await togglePicks(page, 'author', 'github:claude');
      await page.keyboard.press('Escape');

      const chip = page.getByRole('button', {
        name: /^Remove filter: Author claude/,
      });
      await expect(chip).toBeVisible();
      const box = await chip.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);

      await chip.click();
      await expect(page.locator('#pr-rows > .row')).toHaveCount(5);
      await expect(filtersButton(page)).toHaveText(/^Filters$/);
      await expect(chip).toHaveCount(0);
    });

    test('Clear filters resets the filters and leaves the sheet open on the full list (#4076)', async ({
      page,
    }) => {
      await filtersButton(page).click();
      const clear = sheet(page).getByRole('button', { name: 'Clear filters' });
      // Nothing is set yet, so there is nothing to clear.
      await expect(clear).toBeDisabled();

      await togglePicks(page, 'repo', 'forgejo:homelab/three');
      await expect(page.locator('#pr-rows > .row')).toHaveCount(2);
      await expect(clear).toBeEnabled();

      await clear.click();
      await expect(sheet(page)).toBeVisible();
      await expect(page.locator('#pr-rows > .row')).toHaveCount(5);
      await expect(
        sheet(page).getByRole('button', { name: 'Show 5 results' }),
      ).toBeVisible();
      await expect(clear).toBeDisabled();
    });

    test('a live region in the sheet announces the result count as it changes (#4076)', async ({
      page,
    }) => {
      await filtersButton(page).click();
      const count = sheet(page).locator('#filter-sheet-count');
      await expect(count).toHaveAttribute('role', 'status');
      await togglePicks(page, 'repo', 'forgejo:homelab/three');
      await expect(count).toHaveText('2 results');
      await sheet(page).getByRole('button', { name: 'Clear filters' }).click();
      await expect(count).toHaveText('5 results');
    });

    test('the live region is not rewritten when the count is unchanged (#4076)', async ({
      page,
    }) => {
      await filtersButton(page).click();
      const count = sheet(page).locator('#filter-sheet-count');
      await expect(count).toHaveText('5 results');
      await count.evaluate((node) => {
        const w = window as unknown as { __countMutations: number };
        w.__countMutations = 0;
        new MutationObserver((records) => {
          w.__countMutations += records.length;
        }).observe(node, {
          childList: true,
          characterData: true,
          subtree: true,
        });
      });
      // A new sort re-renders the board without changing the count. The sort
      // sits on the search row, not in the sheet (#5896).
      const sort = page.locator('.filter-bar-top #pr-sort-select');
      const other = await sort.evaluate(
        (el: HTMLSelectElement) =>
          Array.from(el.options).find((o) => o.value !== el.value)?.value,
      );
      await sort.selectOption(other as string);
      await settle(page);
      expect(
        await page.evaluate(
          () =>
            (window as unknown as { __countMutations: number })
              .__countMutations,
        ),
      ).toBe(0);
    });

    test('has no axe violations after Clear filters with the sheet open (#4076)', async ({
      page,
    }) => {
      await filtersButton(page).click();
      await togglePicks(page, 'repo', 'forgejo:homelab/three');
      await sheet(page).getByRole('button', { name: 'Clear filters' }).click();
      await expect(
        sheet(page).getByRole('button', { name: 'Show 5 results' }),
      ).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });

    test('a refresh does not change a filter being edited in the sheet', async ({
      page,
    }) => {
      await filtersButton(page).click();
      await togglePicks(page, 'repo', 'github:alrayyes/two');

      await page.evaluate((data) => {
        const w = window as unknown as { __streams: EventSource[] };
        for (const stream of w.__streams)
          stream.onmessage?.(new MessageEvent('message', { data }));
      }, JSON.stringify(snapshot()));
      await settle(page);

      await expect(sheet(page)).toBeVisible();
      expect(await pickedValues(page, 'repo')).toEqual(['github:alrayyes/two']);
    });

    for (const state of ['closed', 'open'] as const) {
      test(`has no axe violations with the sheet ${state}`, async ({
        page,
      }) => {
        if (state === 'open') await filtersButton(page).click();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  });
}

test.describe('the desktop filter bar is unchanged (#828)', () => {
  test.beforeEach(async ({ page }) => {
    await open(page, { width: 1280, height: 800 });
  });

  test('no sheet, every control in the bar', async ({ page }) => {
    // The button only shows and hides them here (#5896).
    await expect(filtersButton(page)).not.toHaveAttribute('aria-haspopup');
    await expect(page.getByLabel('Filter by repo')).toBeVisible();
    await expect(
      page.locator('.quick-pills').getByRole('radio', { name: 'GitHub' }),
    ).toBeVisible();
    await expect(page.locator('#active-filters')).toBeHidden();
  });
});
