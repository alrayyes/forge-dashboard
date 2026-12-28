import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #861, #5879: a stack is one group on the Pull requests list, with a header
// row and its members as numbered steps. A filter that matches one member keeps
// the stack and dims the rest. The group's own markup is pinned by the
// component tests; this is the wiring, the layout at both widths and axe.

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

// The server's facts about a stack, the same on every member but the position.
const stacked = (position: number, members: number[], state = 'success') => ({
  position,
  size: members.length,
  id: `s${members[0]}`,
  members,
  state,
});
const THREE = [838, 839, 840];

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
    stack: stacked(2, THREE),
    stackedOn: { number: 838, url: 'https://example.com/838' },
    stackChildren: [840],
    baseBranch: 'branch-838',
    allowedActions: blockedMerge(838),
  }),
  pr(901, { title: 'Unrelated second' }),
  pr(840, {
    title:
      'Top of the stack with a long title that has to give way first on a phone screen',
    stack: stacked(3, THREE),
    stackedOn: { number: 839, url: 'https://example.com/839' },
    baseBranch: 'branch-839',
    allowedActions: blockedMerge(839),
  }),
  pr(838, {
    title: 'Bottom of the stack',
    stack: stacked(1, THREE),
    stackChildren: [839],
  }),
];

async function open(
  page: Page,
  size = { width: 1280, height: 900 },
  prs: ReturnType<typeof pr>[] = PRS,
  path = '/pull-requests.html',
) {
  await page.setViewportSize(size);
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
          forges: [forgeHealth('github')],
          pullRequests: prs,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto(path);
  await expect(page.locator('#pr-rows .row')).toHaveCount(prs.length);
}

const scrollsSideways = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );

const rowFor = (page: Page, n: number) =>
  page.locator(`#pr-rows .row[data-pr-key$="#${n}"]`);

const group = (page: Page) => page.locator('#pr-rows .stack-group');

const violations = async (page: Page) =>
  (
    await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
  ).violations;

const info = (page: Page) =>
  page.getByRole('button', { name: 'About this stack' });

test.describe('stacked pull requests (#861, #5879)', () => {
  test('a stack is one labelled group of numbered steps among single rows', async ({
    page,
  }) => {
    await open(page);

    const order = await page
      .locator('#pr-rows .row')
      .evaluateAll((rows) =>
        rows.map((r) => (r as HTMLElement).dataset.prKey?.split('#')[1]),
      );
    expect(order).toEqual(['900', '838', '839', '840', '901']);

    await expect(group(page)).toHaveCount(1);
    await expect(
      page.getByRole('group', { name: /Stack of 3.*base main.*3 open/ }),
    ).toBeVisible();
    await expect(group(page).locator('ol > li.stack-member')).toHaveCount(3);
    await expect(group(page).locator('.stack-head .ci-pill')).toBeVisible();
    await expect(rowFor(page, 839).locator('.stack-step')).toContainText(
      'Step 2 of 3',
    );
    await expect(rowFor(page, 900).locator('.stack-step')).toHaveCount(0);
  });

  test('only the bottom step has Merge; the others carry the reason unseen', async ({
    page,
  }) => {
    await open(page);

    const merge = (n: number) =>
      rowFor(page, n).getByRole('button', { name: 'Merge', exact: true });
    await expect(merge(838)).toBeVisible();
    await expect(merge(839)).toHaveCount(0);
    await expect(merge(840)).toHaveCount(0);
    await expect(rowFor(page, 839)).toContainText(
      'Stacked on #838. Merge that one first.',
    );
    // Neither the old chip nor the old note is drawn (#5879).
    await expect(page.locator('#pr-rows .stack-chip')).toHaveCount(0);
    await expect(page.locator('#pr-rows .stack-band')).toHaveCount(0);
    await expect(
      page.locator('#pr-rows .stack-steps .status-area'),
    ).toHaveCount(0);
    await expect(rowFor(page, 839)).not.toContainText('Stack 2 of 3');
  });

  // #8419: a stacked pull request has checks of its own. Its failed run is
  // worth rerunning while Merge stays out because of the stack.
  test('a failing stacked row offers Rerun failed and no Merge', async ({
    page,
  }) => {
    await open(page, { width: 1280, height: 900 }, [
      pr(838, {
        ci: 'failure',
        stack: stacked(1, [838, 839], 'failure'),
        stackChildren: [839],
      }),
      pr(839, {
        ci: 'failure',
        mergeStatus: 'blocked',
        stack: stacked(2, [838, 839], 'failure'),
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
  });

  test('a filter that matches one member keeps the whole stack and says what it hides', async ({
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
    await expect(group(page).locator('.stack-summary')).toContainText(
      '1 open · 2 hidden by filters',
    );
    expect(await violations(page)).toEqual([]);
  });

  test('on a phone the header wraps, the rows are full width and a box holds the stack', async ({
    page,
  }) => {
    await open(page, { width: 390, height: 844 });

    await expect(group(page)).toHaveCSS('border-left-width', '4px');
    await expect(rowFor(page, 840)).toHaveCSS('margin-left', '0px');

    const summary = await group(page).locator('.stack-summary').boundingBox();
    const button = await info(page).boundingBox();
    if (!summary || !button) throw new Error('header not drawn');
    expect(button.y).toBeGreaterThanOrEqual(summary.y + summary.height - 1);
    expect(button.width).toBeGreaterThanOrEqual(44);
    expect(button.height).toBeGreaterThanOrEqual(44);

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

  for (const [name, size] of [
    ['desktop', { width: 1280, height: 900 }],
    ['phone', { width: 390, height: 844 }],
  ] as const) {
    for (const colorScheme of ['light', 'dark'] as const) {
      test.describe(`${name}, ${colorScheme}`, () => {
        test.use({ colorScheme });
        test('the explanation opens on a press, and the page has no axe violations', async ({
          page,
        }) => {
          await open(page, size);
          await info(page).hover();
          await expect(info(page)).toHaveAttribute('aria-expanded', 'false');
          await info(page).click();
          await expect(group(page).locator('.stack-head')).toContainText(
            'the one below moves onto main and becomes the next step',
          );

          expect(await violations(page)).toEqual([]);

          // A hovered member takes the grey of pills and info boxes, so they
          // are scanned on it too (#8935).
          await page.keyboard.press('Escape');
          await rowFor(page, 839).hover({ position: { x: 20, y: 20 } });
          expect(await violations(page)).toEqual([]);
          expect(await scrollsSideways(page)).toBe(false);
        });
      });
    }
  }
});

// #8935: a group of one update in several repositories takes the stack's box.
const SAME = ['example-org/shop-api', 'example-org/shop-web'].map((repo, i) =>
  pr(201 + i, {
    repo,
    title: 'chore(deps): update example-lib to v2.1.0',
    author: 'renovate[bot]',
    kind: 'dependency',
  }),
);

for (const [name, size] of [
  ['desktop', { width: 1280, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`same title, ${name}, ${colorScheme}`, () => {
      test.use({ colorScheme });
      test('the group is boxed, names its repositories in full and passes axe', async ({
        page,
      }) => {
        await open(page, size, SAME, '/bots.html');

        await expect(group(page)).toHaveCSS('border-left-width', '4px');
        for (const repo of await page.locator('#pr-rows .repo-name').all()) {
          expect(
            await repo.evaluate((el) => el.scrollWidth > el.clientWidth),
          ).toBe(false);
        }
        expect(await violations(page)).toEqual([]);
        expect(await scrollsSideways(page)).toBe(false);
      });
    });
  }
}

// The board clips its corners, which would cut the explanation off where the
// stack is the last thing in it. Only a browser lays that out.
test('the explanation of a stack at the foot of the list is not clipped', async ({
  page,
}) => {
  const members = [50, 51];
  await open(page, { width: 390, height: 844 }, [
    pr(50, { stack: stacked(1, members), stackChildren: [51] }),
    pr(51, {
      stack: stacked(2, members),
      stackedOn: { number: 50, url: 'https://example.com/50' },
      baseBranch: 'branch-50',
      draft: false,
    }),
  ]);
  await info(page).click();

  await expect(page.locator('section.board').first()).toHaveCSS(
    'overflow-x',
    'visible',
  );
});

// Two stacks listed one after the other: #5737.
const TWO = [
  pr(10, {
    title: 'First stack bottom',
    stack: stacked(1, [10, 11]),
    stackChildren: [11],
  }),
  pr(11, {
    title: 'First stack top',
    stack: stacked(2, [10, 11]),
    stackedOn: { number: 10, url: 'https://example.com/10' },
    baseBranch: 'branch-10',
    allowedActions: blockedMerge(10),
  }),
  pr(20, {
    title: 'Second stack bottom',
    stack: stacked(1, [20, 21]),
    stackChildren: [21],
  }),
  pr(21, {
    title: 'Second stack top',
    stack: stacked(2, [20, 21]),
    stackedOn: { number: 20, url: 'https://example.com/20' },
    baseBranch: 'branch-20',
    allowedActions: blockedMerge(20),
  }),
];

for (const [name, size] of [
  ['desktop', { width: 1280, height: 900 }],
  ['phone', { width: 390, height: 844 }],
] as const) {
  test(`two stacks are set apart by a gap, a rule and the next header, ${name}`, async ({
    page,
  }) => {
    await open(page, size, TWO);

    await expect(group(page)).toHaveCount(2);
    await expect(group(page).nth(1)).toHaveCSS('border-top-style', 'solid');
    await expect(group(page).nth(1)).toHaveCSS('margin-top', '18px');
    await expect(group(page).locator('.stack-size')).toHaveText([
      'Stack of 2',
      'Stack of 2',
    ]);
  });
}
