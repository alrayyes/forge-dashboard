import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import {
  closedMilestoneIssue,
  fullLinkedPullRequest,
  fullMilestoneIssue,
  fullMilestoneIssues,
} from './milestone-issues-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// An issue row in a milestone shows it as a dashed chip, cut with an ellipsis,
// whose full name is its accessible name and which opens the milestone's
// dialog on a click, with the issues the server lists for it.

const LONG =
  'A milestone with a very long name that cannot fit on one line of a phone';

function issue(
  number: number,
  title: string,
  milestone: string | null,
  counts = { openCount: 1, closedCount: 0 },
  labels: { name: string; color: string }[] = [],
) {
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
      ...counts,
      complete: true,
      url: 'https://github.com/alrayyes/app/milestone/1',
    },
    labels,
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
  };
}

const LABELS = [
  { name: 'bug', color: 'd73a4a' },
  { name: 'enhancement', color: 'a2eeef' },
  { name: 'needs design', color: 'cfd3d7' },
];

const ISSUES = [
  issue(1, 'Short milestone', 'v2.0'),
  issue(2, 'Long milestone', LONG),
  issue(3, 'No milestone', null),
  // The same row twice, but for the counts: the second draws a fill and a count.
  issue(4, 'Same row plain', LONG, { openCount: 0, closedCount: 0 }, LABELS),
  issue(5, 'Same row count', LONG, { openCount: 5, closedCount: 3 }, LABELS),
  // Last, since the last row has no rule under it and is shorter.
  issue(6, 'Last row', null),
];

// The repository the closed issue's "Closed by" pill points into.
const TRACKED = {
  forge: 'github',
  fullName: 'alrayyes/app',
  url: 'https://github.com/alrayyes/app',
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
};

async function open(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...fullDashboard([], ISSUES), repos: [TRACKED] }),
    }),
  );
  await page.route('**/api/v1/milestones/**', (route) => {
    const closed = route.request().url().includes('state=closed');
    const body = fullMilestoneIssues({
      repo: 'alrayyes/app',
      milestone: {
        number: 1,
        // The dialog is named for what the server says, the chip's milestone.
        title: LONG,
        state: 'open',
        dueOn: null,
        url: 'https://github.com/alrayyes/app/milestone/1',
      },
      openCount: 2,
      closedCount: 1,
      complete: true,
      items: closed
        ? [closedMilestoneIssue({ number: 3, title: 'Login loops' })]
        : [
            fullMilestoneIssue({
              number: 1,
              title: 'Search forgets the filter',
            }),
            fullMilestoneIssue({
              number: 2,
              title: 'Export is slow',
              linked: [{ key: 'github:alrayyes/app#20', relation: 'closes' }],
            }),
          ],
      pullRequests: {
        'github:alrayyes/app#20': fullLinkedPullRequest({
          number: 20,
          repo: 'alrayyes/app',
        }),
      },
      moreUrl: 'https://github.com/alrayyes/app/milestone/1',
    });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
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

  test('a long name is cut, and a click opens the milestone dialog, not the issue', async ({
    page,
  }) => {
    await open(page);
    const chip = row(page, 'Long milestone').locator('.milestone-chip');
    await expect(chip).toHaveAccessibleName(
      `Milestone: ${LONG}, 0 of 1 issue closed`,
    );
    await expect(chip).toHaveAttribute('aria-haspopup', 'dialog');
    await expect(
      chip.locator('xpath=..').locator('.milestone-count'),
    ).toHaveText('0/1');
    const name = chip.locator('.milestone-chip-name').first();
    expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
      true,
    );
    expect((await chip.boundingBox())?.width).toBeLessThanOrEqual(240);

    await chip.click();
    const dialog = page.getByRole('dialog', { name: LONG });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: /Search forgets the filter/ }),
    ).toBeVisible();
    await expect(dialog.getByRole('heading', { name: /Closed/ })).toBeVisible();
    await expect(dialog.locator('.milestone-chip')).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(chip).toBeFocused();
  });

  test("in the milestone dialog an issue's title and a pull request pill replace it with the page's pop-up and stay on the page", async ({
    page,
    context,
  }) => {
    await open(page);
    const chip = row(page, 'Long milestone').locator('.milestone-chip');
    await chip.click();
    const milestone = page.getByRole('dialog', { name: LONG });
    const here = page.url();
    let tabs = 0;
    context.on('page', () => tabs++);

    await milestone.getByRole('button', { name: /#2 Export is slow/ }).click();
    const issue = page.getByRole('dialog', { name: /^Issue details/ });
    await expect(issue).toBeVisible();
    await expect(milestone).toBeHidden();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(chip).toBeFocused();

    await chip.click();
    await milestone.locator('button.linked-pr').first().click();
    await expect(
      page.getByRole('dialog', { name: /^(Pull request|Issue) details/ }),
    ).toBeVisible();
    await expect(milestone).toBeHidden();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(chip).toBeFocused();
    expect(page.url()).toBe(here);
    expect(tabs).toBe(0);
  });

  test('the "Closed by" pill of a tracked repository opens here, and a Ctrl click still goes to the forge (#7205)', async ({
    page,
    context,
  }) => {
    await context.route('https://github.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: 'forge' }),
    );
    await open(page);
    const chip = row(page, 'Long milestone').locator('.milestone-chip');
    await chip.click();
    const milestone = page.getByRole('dialog', { name: LONG });
    await milestone.getByRole('button', { name: /^Closed \d/ }).click();
    const pill = milestone.getByRole('link', {
      name: 'Closed by #30, pull request',
    });
    const [tab] = await Promise.all([
      context.waitForEvent('page'),
      pill.click({ modifiers: ['ControlOrMeta'] }),
    ]);
    await tab.close();
    await expect(milestone).toBeVisible();

    let tabs = 0;
    context.on('page', () => tabs++);
    await pill.click();
    await expect(
      page.getByRole('dialog', { name: /^(Pull request|Issue) details/ }),
    ).toBeVisible();
    await expect(milestone).toBeHidden();
    expect(tabs).toBe(0);
  });

  for (const width of [390, 768, 1280]) {
    test(`the progress makes no row taller or wider at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      const plain = row(page, 'Same row plain');
      const counted = row(page, 'Same row count');
      await expect(counted.locator('.milestone-count')).toHaveText('3/8');
      await expect(plain.locator('.milestone-count')).toHaveCount(0);

      const height = async (r: typeof plain) => (await r.boundingBox())?.height;
      expect(await height(counted)).toBe(await height(plain));
      expect(
        await page
          .locator('#issue-rows')
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
      ).toBe(true);
    });
  }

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
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('button', { name: /^Closed \d/ }).click();
        await expect(
          dialog.getByRole('button', { name: /Login loops/ }),
        ).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
        expect(
          await dialog.evaluate((el) => el.scrollWidth > el.clientWidth),
        ).toBe(false);
      });
    }
  }

  test("an issue's pop-up shows its milestone, which replaces it, and none shows no chip", async ({
    page,
  }) => {
    await open(page);
    await row(page, 'No milestone').getByRole('button').first().click();
    const none = page.getByRole('dialog', { name: /^Issue details/ });
    await expect(none).toBeVisible();
    await expect(none.locator('.milestone-chip')).toHaveCount(0);
    await page.keyboard.press('Escape');

    const title = row(page, 'Long milestone').getByRole('button').first();
    await title.click();
    const popUp = page.getByRole('dialog', { name: /^Issue details/ });
    const chip = popUp.locator('.milestone-chip');
    await expect(chip).toHaveAccessibleName(
      `Milestone: ${LONG}, 0 of 1 issue closed`,
    );
    await chip.click();
    const milestone = page.getByRole('dialog', { name: LONG });
    await expect(milestone).toBeVisible();
    await expect(popUp).toBeHidden();
    await expect(page.getByRole('dialog')).toHaveCount(1);

    // The whole chain ends on one Escape, at what opened the first dialog.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(title).toBeFocused();
  });

  test("a chain from the pop-up through the milestone to an issue ends on one Escape, at the row's title", async ({
    page,
  }) => {
    await open(page);
    const title = row(page, 'Long milestone').getByRole('button').first();
    await title.click();
    await page
      .getByRole('dialog', { name: /^Issue details/ })
      .locator('.milestone-chip')
      .click();
    await page
      .getByRole('dialog', { name: LONG })
      .getByRole('button', { name: /#2 Export is slow/ })
      .click();
    await expect(
      page.getByRole('dialog', { name: /^Issue details/ }),
    ).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(title).toBeFocused();
  });

  // Three dialogs, each replacing the last: only the whole app wires the first
  // opener through all of them (#7036).
  test("a chain from the pop-up through the milestone to a pull request ends on Close, at the row's title", async ({
    page,
  }) => {
    await open(page);
    const title = row(page, 'Long milestone').getByRole('button').first();
    await title.click();
    await page
      .getByRole('dialog', { name: /^Issue details/ })
      .locator('.milestone-chip')
      .click();
    const milestone = page.getByRole('dialog', { name: LONG });
    await milestone.locator('button.linked-pr').first().click();
    await expect(milestone).toBeHidden();
    await expect(page.getByRole('dialog')).toHaveCount(1);

    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Close' })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(title).toBeFocused();
  });

  for (const width of [390, 768, 1280]) {
    for (const theme of ['light', 'dark'] as const) {
      test(`the pop-up's chip is at least a 24px target without violations or overflow at ${width}px in ${theme} mode`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width, height: 900 });
        await open(page);
        await row(page, 'Long milestone').getByRole('button').first().click();
        const popUp = page.getByRole('dialog', { name: /^Issue details/ });
        const chip = popUp.locator('.milestone-chip');
        await expect(chip).toBeVisible();
        if (width === 390) {
          expect((await chip.boundingBox())?.height).toBeGreaterThanOrEqual(24);
        }
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
        expect(
          await popUp.evaluate((el) => el.scrollWidth > el.clientWidth),
        ).toBe(false);
        const box = await chip.boundingBox();
        const dialogBox = await popUp.boundingBox();
        expect(
          box &&
            dialogBox &&
            box.x + box.width <= dialogBox.x + dialogBox.width,
        ).toBe(true);
      });
    }
  }
});
