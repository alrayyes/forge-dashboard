import { fullIssue } from '../../../../tests/full-rows-helper';
import { beforeOpening, board, forgeHealth } from './moved-spec-server';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/forge-mark-rows.spec.ts (#5931): the real pages are
// mounted over a stand-in server.

// Every row that names a repository leads with its forge's mark, named for a
// screen reader, on Pull requests, Issues, Bots and the Audit log, while the
// rows come from more than one forge, and with only one (#8382). Invented data
// only.
// https://github.com/alrayyes/forge-dashboard/issues/7860

test.beforeEach(({ page }) => beforeOpening(page));

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const REPOS = [
  { forge: 'github', repo: 'example-org/sample-app', word: 'GitHub' },
  { forge: 'forgejo', repo: 'demo-team/widget-kit', word: 'Forgejo' },
];

type Row = ReturnType<typeof pull>;

const ago = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

const pull = (number: number, over: Record<string, unknown>) => ({
  number,
  title: `Change ${number}`,
  url: `https://example.com/pull/${number}`,
  author: 'ada-example',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: ago(120),
  updatedAt: ago(120),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  ...over,
});

const issue = (number: number, over: Record<string, unknown>) => ({
  number,
  title: `Problem ${number}`,
  url: `https://example.com/issues/${number}`,
  author: 'ada-example',
  labels: [],
  createdAt: ago(120),
  updatedAt: ago(120),
  ...over,
});

const PULLS = REPOS.map((r, i) => pull(i + 1, r));
const BOTS = REPOS.map((r, i) =>
  pull(i + 10, { ...r, kind: 'dependency', author: 'dependabot' }),
);
const ISSUES = REPOS.map((r, i) => issue(i + 1, r));

async function mock(page: Page, pullRequests: Row[], issues: object[]) {
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        board({
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          pullRequests,
          issues: issues.map((i) => fullIssue(i as never)),
          openIssueCount: issues.length,
        }),
      ),
    }),
  );
}

async function expectMarks(page: Page, rows: string) {
  for (const { repo, forge, word } of REPOS) {
    const row = page.locator(rows, { hasText: repo });
    // Rows draw it in .forge-mark-cell, the Audit log target in .target-mark.
    const cell = row.locator('.forge-mark-cell, .target-mark');
    await expect(cell.locator('svg.forge-mark')).toHaveAttribute(
      'data-mark',
      forge,
    );
    await expect(cell.locator('svg.forge-mark')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    await expect(cell.locator('.sr-only')).toHaveText(word);
    await expect(row.locator('.forge-badge')).toHaveCount(0);
  }
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

test.describe('the forge mark on every row that names a repository (#7860)', () => {
  test('Pull requests rows', async ({ page }) => {
    await mock(page, PULLS, []);
    await page.goto('/pull-requests.html');
    await expectMarks(page, '#pr-rows > .row');
  });

  test('Bots rows', async ({ page }) => {
    await mock(page, BOTS, []);
    await page.goto('/bots.html');
    await expectMarks(page, '#pr-rows > .row');
  });

  test('Issues rows', async ({ page }) => {
    await mock(page, [], ISSUES);
    await page.goto('/issues.html');
    await expectMarks(page, '#issue-rows > .row');
  });

  test('Audit log targets', async ({ page }) => {
    await page.route('**/api/v1/server-events/facets*', (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'counts are off in this test' }),
      }),
    );
    await page.route('**/api/v1/server-events*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          events: REPOS.map((r, i) => ({
            id: i + 1,
            at: ago(i + 1),
            type: 'forge_call',
            severity: 'info',
            subject: 'merge',
            code: 'done',
            attrs: {
              forge: r.forge,
              repo: r.repo,
              number: String(i + 1),
              initiator: 'user',
            },
          })),
          cut: false,
        }),
      }),
    );
    await mock(page, [], []);
    await page.goto('/audit-log.html');
    await expectMarks(page, '.event-row');
  });
});

// One forge in the rows, or a filter that leaves one: the mark stays, and
// neither the row grid nor axe minds it. Only a browser shows the grid.
// https://github.com/alrayyes/forge-dashboard/issues/8382
const ONE = [REPOS[0]];
const RELEASES = ONE.map((r, i) =>
  pull(i + 20, {
    ...r,
    kind: 'release',
    title: `chore(main): release 1.${i}.0`,
  }),
);
const ONE_FORGE_PAGES = [
  {
    name: 'Pull requests',
    path: '/pull-requests.html',
    pulls: ONE.map((r, i) => pull(i + 1, r)),
    issues: [] as object[],
    rows: '#pr-rows > .row',
  },
  {
    name: 'Issues',
    path: '/issues.html',
    pulls: [] as Row[],
    issues: ONE.map((r, i) => issue(i + 1, r)),
    rows: '#issue-rows > .row',
  },
  {
    name: 'Releases',
    path: '/releases.html',
    pulls: RELEASES,
    issues: [] as object[],
    rows: '#pr-rows > .row',
  },
];

test.describe('one forge in the rows still draws the mark (#8382)', () => {
  for (const { name, path, pulls, issues, rows } of ONE_FORGE_PAGES) {
    test(`${name}: mark, no sideways scroll and axe at 390, 768 and 1280, light and dark`, async ({
      page,
    }) => {
      await mock(page, pulls, issues);
      await page.goto(path);
      const cell = page.locator(rows).first().locator('.forge-mark-cell');
      await expect(cell.locator('svg.forge-mark')).toHaveAttribute(
        'data-mark',
        'github',
      );
      await expect(cell.locator('.sr-only')).toHaveText('GitHub');
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        for (const width of [1280, 768, 390]) {
          await page.setViewportSize({ width, height: 844 });
          await expect(cell.locator('svg.forge-mark')).toBeVisible();
          expect(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth <=
                document.documentElement.clientWidth,
            ),
          ).toBe(true);
          const results = await new AxeBuilder({ page })
            .withTags(AXE_TAGS)
            .analyze();
          expect(results.violations).toEqual([]);
        }
      }
    });
  }
});
