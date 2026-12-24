import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #861: stacked pull requests. Each row in a stack carries a chip with its
// place only (the note says what it depends on), the members sit together in position order,
// a filter that matches one member keeps the stack and dims the rest, and a
// phone gets a short chip and a thin rule instead of indentation.

let clock = Date.now();
function pr(number: number, over: Record<string, unknown>) {
  clock -= 60_000;
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `PR ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    mergeStatus: 'mergeable',
    labels: [],
    createdAt: new Date(clock).toISOString(),
    updatedAt: new Date(clock).toISOString(),
    behind: false,
    stack: null,
    stackedOn: null,
    stackChildren: [],
    baseBranch: 'main',
    headBranch: `branch-${number}`,
    crossRepository: false,
    ...over,
  };
}

const blockedMerge = (parent: number) => [
  {
    action: 'merge',
    blocked: {
      code: 'stacked',
      message: `Stacked on #${parent}. Merge that one first.`,
      next: `Merge unlocks once #${parent} merges and this pull request is retargeted. Auto-merge is unavailable until then.`,
    },
  },
  { action: 'close' },
];

// Server order, newest first: the stack's members are scattered on purpose.
const PRS = [
  pr(900, { title: 'Unrelated newest' }),
  pr(839, {
    title: 'Middle of the stack',
    stack: { position: 2, size: 3 },
    stackedOn: { number: 838, url: 'https://example.com/838' },
    stackChildren: [840],
    baseBranch: 'branch-838',
    allowedActions: blockedMerge(838),
  }),
  pr(901, { title: 'Unrelated second' }),
  pr(840, {
    title:
      'Top of the stack with a long title that has to give way first on a phone screen',
    stack: { position: 3, size: 3 },
    stackedOn: { number: 839, url: 'https://example.com/839' },
    baseBranch: 'branch-839',
    allowedActions: blockedMerge(839),
  }),
  pr(838, {
    title: 'Bottom of the stack',
    stack: { position: 1, size: 3 },
    stackChildren: [839],
  }),
];

async function open(
  page: Page,
  size = { width: 1280, height: 900 },
  prs: ReturnType<typeof pr>[] = PRS,
) {
  await page.setViewportSize(size);
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/settings/bot-pr-updates', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ allowBotPrUpdates: false }),
    }),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: prs,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row')).toHaveCount(prs.length);
}

const rowFor = (page: Page, n: number) =>
  page.locator(`#pr-rows .row[data-pr-key$="#${n}"]`);

test.describe('stacked pull requests (#861)', () => {
  test('a stacked row has a chip with only its place; others have none', async ({
    page,
  }) => {
    await open(page);

    await expect(rowFor(page, 838).locator('.stack-chip')).toContainText(
      'Stack 1 of 3',
    );
    await expect(rowFor(page, 839).locator('.stack-chip')).toContainText(
      'Stack 2 of 3',
    );
    await expect(rowFor(page, 839).locator('.stack-chip')).not.toContainText(
      'waits for',
    );
    await expect(rowFor(page, 838).locator('.stack-chip')).not.toContainText(
      'merges first',
    );
    await expect(page.locator('#pr-rows .stack-wait')).toHaveCount(0);
    await expect(rowFor(page, 900).locator('.stack-chip')).toHaveCount(0);
    await expect(rowFor(page, 901).locator('.stack-chip')).toHaveCount(0);
  });

  test('the members sit together in position order, at the slot of the first one, in a plain nested list', async ({
    page,
  }) => {
    await open(page);

    const order = await page
      .locator('#pr-rows .row')
      .evaluateAll((rows) =>
        rows.map((r) => (r as HTMLElement).dataset.prKey?.split('#')[1]),
      );
    expect(order).toEqual(['900', '838', '839', '840', '901']);

    const group = page.locator('#pr-rows ul.stack-group');
    await expect(group).toHaveCount(1);
    await expect(group).toHaveAttribute('aria-label', /Stack of 3/);
    await expect(group.locator('> li.stack-member')).toHaveCount(3);
    await expect(page.locator('#pr-rows [role="tree"]')).toHaveCount(0);
  });

  test("a child says what it targets and shows the server's reason on Merge", async ({
    page,
  }) => {
    await open(page);

    const child = rowFor(page, 839);
    // The dependency is said once, in the Merge note (#7636).
    await expect(child.locator('.stack-note')).toHaveCount(0);
    await expect(child).toContainText('Stacked on #838. Merge that one first.');
    await expect(child).toContainText('Auto-merge is unavailable until then.');
    await expect(child.getByText(/Depends on #838/)).toHaveCount(0);
    await expect(
      child.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveAttribute('aria-disabled', 'true');

    await expect(rowFor(page, 838).locator('.stack-note')).toHaveCount(0);
  });

  // #8419: a stacked pull request has checks of its own. Its failed run is
  // worth rerunning while Merge stays blocked by the stack.
  test('a failing stacked row offers Rerun failed and still says what it is stacked on', async ({
    page,
  }) => {
    await open(page, { width: 1280, height: 900 }, [
      pr(838, {
        ci: 'failure',
        stack: { position: 1, size: 2 },
        stackChildren: [839],
      }),
      pr(839, {
        ci: 'failure',
        mergeStatus: 'blocked',
        stack: { position: 2, size: 2 },
        stackedOn: { number: 838, url: 'https://example.com/838' },
        baseBranch: 'branch-838',
        allowedActions: [
          ...blockedMerge(838),
          { action: 'rerun_checks', primary: true },
        ],
      }),
    ]);

    const child = rowFor(page, 839);
    await expect(
      child.getByRole('button', { name: 'Rerun failed' }),
    ).toBeVisible();
    await expect(
      child.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
    await expect(child).toContainText('Stacked on #838. Merge that one first.');
  });

  test('a filter that matches one member keeps the whole stack and dims the others', async ({
    page,
  }) => {
    await open(page);

    await page
      .getByRole('combobox', { name: 'Filter by title' })
      .fill('Middle of');

    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
    await expect(rowFor(page, 900)).toHaveCount(0);
    await expect(rowFor(page, 839)).not.toHaveClass(/stack-dim/);
    await expect(rowFor(page, 838)).toHaveClass(/stack-dim/);
    await expect(rowFor(page, 840)).toHaveClass(/stack-dim/);
    await expect(rowFor(page, 838)).toContainText("Doesn't match the filters");
  });

  test('tapping the chip lists the stack', async ({ page }) => {
    await open(page);

    const chip = rowFor(page, 839).locator('.stack-chip');
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
    await chip.click();

    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    const members = rowFor(page, 839).locator('.stack-members li');
    await expect(members).toHaveCount(3);
    await expect(members.nth(0)).toContainText('#838');
    await expect(members.nth(1)).toContainText('this one');
    await expect(members.nth(2)).toContainText('#840');
  });

  test('on a phone the chip is short, the title gives way and a rule replaces indentation', async ({
    page,
  }) => {
    await open(page, { width: 390, height: 844 });

    const chip = rowFor(page, 840).locator('.stack-chip');
    const chipBox = await chip.boundingBox();
    expect(chipBox?.width ?? 999).toBeLessThan(140);

    await expect(rowFor(page, 840)).toHaveCSS('border-left-width', '2px');
    await expect(rowFor(page, 840)).toHaveCSS('margin-left', '0px');

    const title = rowFor(page, 840).locator('.title-text');
    expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
      true,
    );
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
  });

  test(`a stacked list has no axe violations at every width`, async ({
    page,
  }) => {
    for (const [name, size] of [
      ['desktop', { width: 1280, height: 900 }],
      ['phone', { width: 390, height: 844 }],
    ] as const) {
      await test.step(`${name}`, async () => {
        await open(page, size);

        await rowFor(page, 839).locator('.stack-chip').click();

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();

        expect(results.violations).toEqual([]);
      });
    }
  });
});

// Two stacks listed one after the other: #5737.
const TWO = [
  pr(10, {
    title: 'First stack bottom',
    stack: { position: 1, size: 2 },
    stackChildren: [11],
  }),
  pr(11, {
    title: 'First stack top',
    stack: { position: 2, size: 2 },
    stackedOn: { number: 10, url: 'https://example.com/10' },
    baseBranch: 'branch-10',
    allowedActions: blockedMerge(10),
  }),
  pr(20, {
    title: 'Second stack bottom',
    stack: { position: 1, size: 3 },
    stackChildren: [21],
  }),
  pr(21, {
    title: 'Second stack middle',
    stack: { position: 2, size: 3 },
    stackedOn: { number: 20, url: 'https://example.com/20' },
    stackChildren: [22],
    baseBranch: 'branch-20',
    allowedActions: blockedMerge(20),
  }),
  pr(22, {
    title: 'Second stack top',
    stack: { position: 3, size: 3 },
    stackedOn: { number: 21, url: 'https://example.com/21' },
    baseBranch: 'branch-21',
    allowedActions: blockedMerge(21),
  }),
];

test.describe('two stacks under each other (#5737)', () => {
  for (const [name, size] of [
    ['desktop', { width: 1280, height: 900 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`${name}, ${colorScheme}`, () => {
        test.use({ colorScheme });
        test(`each stack is its own labelled group, set apart by a gap and a rule`, async ({
          page,
        }) => {
          await page.setViewportSize(size);
          await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
            route.abort(),
          );
          await page.route(
            '**/api/v1/settings/bot-pr-updates',
            (route: Route) =>
              route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ allowBotPrUpdates: false }),
              }),
          );
          await page.route('**/api/v1/dashboard*', (route: Route) =>
            route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(
                dashboardBody({
                  generatedAt: new Date().toISOString(),
                  forges: [forgeHealth('github')],
                  pullRequests: TWO,
                  issues: [],
                  repos: [],
                  hiddenDrafts: 0,
                }),
              ),
            }),
          );
          await page.goto('/pull-requests.html');
          await expect(page.locator('#pr-rows .row')).toHaveCount(TWO.length);

          const groups = page.locator('#pr-rows ul.stack-group');
          await expect(groups).toHaveCount(2);
          await expect(groups.nth(0)).toHaveAttribute(
            'aria-label',
            /from #10$/,
          );
          await expect(groups.nth(1)).toHaveAttribute(
            'aria-label',
            /from #20$/,
          );
          await expect(groups.nth(1)).toHaveCSS('border-top-style', 'solid');
          await expect(groups.nth(1)).toHaveCSS('margin-top', '12px');
          // A visible label opens each group, read once: the list carries the
          // name, the label is hidden from a screen reader.
          const labels = page.locator('#pr-rows ul.stack-group > .stack-label');
          await expect(labels).toHaveText(['Stack of 2', 'Stack of 3']);
          await expect(labels.first()).toBeVisible();
          await expect(labels.first()).toHaveAttribute('aria-hidden', 'true');
          await expect(groups.nth(1)).toHaveAttribute(
            'aria-label',
            'Stack of 3 pull requests, from #20',
          );
          await expect(page.locator('#pr-rows .stack-wait')).toHaveCount(0);

          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(results.violations).toEqual([]);
        });
      });
    }
  }
});
