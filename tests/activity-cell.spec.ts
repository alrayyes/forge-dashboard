import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// Pull requests, Bots and Issues rows show who it is from and one dated line
// in one narrow Activity cell, where the author, Created and Updated were three
// cells. https://github.com/alrayyes/forge-dashboard/issues/5868

const ago = (seconds: number) =>
  new Date(Date.now() - seconds * 1000).toISOString();

const LONG =
  'Keep the title wide: a long pull request title that has to be cut or wrapped somewhere along the row';

function pr(number: number, over: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: number === 1 ? LONG : `Pull request ${number}`,
    url: `https://example.test/alrayyes/app/pull/${number}`,
    author: 'demo-user',
    authorUrl: 'https://example.test/demo-user',
    draft: false,
    ci: 'success',
    checks: {
      passed: 4,
      running: 0,
      waiting: 0,
      failed: 0,
      skipped: 0,
      unknown: 0,
    },
    labels: [],
    createdAt: ago(3 * 86400),
    updatedAt: ago(6 * 60),
    mergeStatus: 'mergeable',
    kind: 'regular',
    authorAvatarUrl: '',
    behind: false,
    editedByOthers: false,
    headSha: 'abc1234',
    baseBranch: 'main',
    headBranch: `branch-${number}`,
    crossRepository: false,
    stack: null,
    stackedOn: null,
    stackChildren: [],
    requestedReviewerLogins: [],
    reviewComments: 0,
    conversationComments: 0,
    closesIssues: [],
    refsIssues: [],
    mentionsIssues: [],
    unresolvedThreads: null,
    awaitingWorkflowApproval: false,
    runAwaitingApproval: 'not_waiting',
    checksIncomplete: false,
    reviewRequestedFromMe: false,
    empty: false,
    allowedActions: [],
    status: null,
    readyToMerge: false,
    failingCi: false,
    outOfDate: false,
    greenBehindBase: false,
    needsReview: false,
    autoUpdate: { enabled: false, source: 'repo', unavailable: null },
    ...over,
  };
}

const PULLS = [
  pr(1),
  pr(2),
  pr(3, {
    author: 'dependabot[bot]',
    authorUrl: 'https://example.test/apps/dependabot',
    kind: 'dependency',
    title: 'Bump left-pad from 1.0.0 to 1.0.1',
  }),
];

const ISSUES = [
  {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 9,
    title: LONG,
    url: 'https://example.test/alrayyes/app/issues/9',
    author: 'demo-user',
    authorUrl: 'https://example.test/demo-user',
    authorAvatarUrl: '',
    labels: [],
    milestone: null,
    housekeeping: false,
    linkedPullRequests: [],
    mentionedByPullRequests: [],
    referencedByPullRequests: [],
    createdAt: ago(3 * 86400),
    updatedAt: ago(6 * 60),
  },
];

async function open(page: Page, url: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        pullRequests: PULLS,
        issues: ISSUES,
        openIssueCount: ISSUES.length,
        navCounts: navCountsFor(PULLS, ISSUES.length),
        repos: [],
        hiddenDrafts: 0,
        hiddenDraftsByPage: { pullRequests: 0, releases: 0, bots: 0 },
        mainBranchPage: {
          generatedAt: new Date().toISOString(),
          forges: [],
          branches: [],
        },
        autoMerged: [],
        queuedActions: [],
        readIntervalSeconds: 60,
        recentlyStarted: false,
        hideDependencyDashboard: false,
        ignoredTitlesSet: false,
        firstRefreshDone: true,
      }),
    }),
  );
  await page.goto(url);
}

const LISTS = [
  { name: 'Pull requests', url: '/pull-requests.html', rows: '#pr-rows' },
  { name: 'Bots', url: '/bots.html', rows: '#pr-rows' },
  { name: 'Issues', url: '/issues.html', rows: '#issue-rows' },
];
const WIDTHS = [1280, 1920, 390];
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

for (const list of LISTS) {
  for (const width of WIDTHS) {
    test(`${list.name} at ${width}px: one Activity cell, a two-line row, a wide title, no axe violations`, async ({
      page,
    }) => {
      await open(page, list.url, width);
      const first = page.locator(`${list.rows} > .row`).first();
      await expect(first).toBeVisible();

      // One cell, not an author and two dates.
      await expect(first.locator('.activity')).toHaveCount(1);
      await expect(
        first.locator('.created, .updated, .time-label'),
      ).toHaveCount(0);
      await expect(first.locator('.activity time')).toHaveCount(1);
      await expect(first.locator('.activity .author-link')).toHaveCount(1);

      const m = await first.evaluate((row) => {
        const box = (sel: string) =>
          (
            row.querySelector(sel) as HTMLElement | null
          )?.getBoundingClientRect();
        return {
          height: row.getBoundingClientRect().height,
          title: box('.title-cell')?.width ?? 0,
          activity: box('.activity')?.width ?? 0,
          activityShown: getComputedStyle(
            row.querySelector('.activity') as HTMLElement,
          ).display,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      expect(m.overflow).toBeLessThanOrEqual(0);
      if (width >= 1280) {
        // The cell is 170px, the title keeps what the two dates gave back.
        expect(m.activity).toBeGreaterThanOrEqual(168);
        expect(m.activity).toBeLessThanOrEqual(172);
        expect(m.title).toBeGreaterThanOrEqual(width === 1920 ? 600 : 300);
        // Two lines of content, not three.
        expect(m.height).toBeLessThanOrEqual(80);
      } else {
        // The phone card keeps the cell in its meta line.
        expect(m.activityShown).not.toBe('none');
      }

      const axe = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      expect(axe.violations).toEqual([]);
    });
  }
}

test('the line says updated by default and opened when sorted by Created', async ({
  page,
}) => {
  await open(page, '/pull-requests.html', 1280);
  const when = page
    .locator('#pr-rows > .row')
    .first()
    .locator('.activity-when');
  await expect(when).toContainText('updated 6m ago');
  const updated = await when.locator('time').getAttribute('datetime');
  expect(Date.now() - Date.parse(updated ?? '')).toBeLessThan(10 * 60_000);

  await page.locator('#pr-sort-select').selectOption('created');
  await expect(when).toContainText('opened 3d ago');
  await expect(when.locator('time')).toHaveAttribute('datetime', /.+/);
  const opened = await when.locator('time').getAttribute('datetime');
  expect(Date.now() - Date.parse(opened ?? '')).toBeGreaterThan(2 * 86_400_000);
});

test('a bot shows a bot tag, and the link is named by the visible name', async ({
  page,
}) => {
  await open(page, '/bots.html', 1280);
  const link = page.locator('#pr-rows .author-link').first();
  await expect(link).toContainText('dependabot');
  await expect(link).not.toContainText('[bot]');
  await expect(link.locator('.bot-tag')).toHaveText('bot');
  await expect(link).not.toHaveAttribute('aria-label', /.+/);
  await expect(link).toHaveAccessibleName('dependabot bot');
});

for (const list of LISTS) {
  test(`${list.name}: the date's tip gives both exact times, by keyboard and by hover, and Escape dismisses it`, async ({
    page,
  }) => {
    await open(page, list.url, 1280);
    const when = page
      .locator(`${list.rows} > .row`)
      .first()
      .locator('.when-tip-host');
    const tip = when.locator('.when-tip');
    await expect(tip).toBeHidden();

    // Keyboard: Tab from the author link reaches the date.
    await page.locator(`${list.rows} > .row .author-link`).first().focus();
    await page.keyboard.press('Tab');
    await expect(when).toBeFocused();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('Opened');
    await expect(tip).toContainText('Updated');
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(when).toBeFocused();

    // Hover, with the pointer able to move onto the tip itself.
    await when.evaluate((el) => el.blur());
    await when.hover();
    await expect(tip).toBeVisible();
    await tip.hover();
    await expect(tip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();

    // No row dialog opened under the pointer or the key.
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  });
}

// The board clips what spills past its edge, and the last row of a list sits
// on that edge: a tip opening downward was cut off there (WCAG 1.4.13).
for (const list of LISTS) {
  for (const width of [1280, 1920, 390]) {
    for (const which of ['first', 'last'] as const) {
      for (const how of ['hover', 'keyboard'] as const) {
        test(`${list.name} at ${width}px: the ${which} row's date tip is whole and hit-testable by ${how}`, async ({
          page,
        }) => {
          await open(page, list.url, width);
          const rows = page.locator(`${list.rows} > .row`);
          const row = which === 'first' ? rows.first() : rows.last();
          const host = row.locator('.when-tip-host');
          const tip = host.locator('.when-tip');
          await host.scrollIntoViewIfNeeded();
          if (how === 'hover') {
            await host.hover();
          } else {
            await row.locator('.author-link').focus();
            await page.keyboard.press('Tab');
            await expect(host).toBeFocused();
          }
          await expect(tip).toBeVisible();

          const m = await tip.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const board = el.closest('section.board')!.getBoundingClientRect();
            const hits: boolean[] = [];
            for (const fx of [0.05, 0.5, 0.95]) {
              for (const fy of [0.1, 0.5, 0.9]) {
                const at = document.elementFromPoint(
                  r.left + r.width * fx,
                  r.top + r.height * fy,
                );
                hits.push(!!at && (at === el || el.contains(at)));
              }
            }
            return {
              top: r.top,
              bottom: r.bottom,
              left: r.left,
              right: r.right,
              board: {
                top: board.top,
                bottom: board.bottom,
                left: board.left,
                right: board.right,
              },
              hits,
            };
          });
          expect(m.top).toBeGreaterThanOrEqual(m.board.top - 0.5);
          expect(m.bottom).toBeLessThanOrEqual(m.board.bottom + 0.5);
          expect(m.left).toBeGreaterThanOrEqual(m.board.left - 0.5);
          expect(m.right).toBeLessThanOrEqual(m.board.right + 0.5);
          expect(m.hits).toEqual(Array(9).fill(true));
        });
      }
    }
  }
}
