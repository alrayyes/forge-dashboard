import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { checkLinkName } from './check-link-name-helper';
import { type Reply, serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import { closeStream } from './fake-stream-helper';
import { createFirstRefreshGate, twoFrames } from './first-refresh-gate-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import {
  branchFields,
  countFields,
  draftFields,
  mainBranchPageOf,
  navCountsFor,
} from './nav-counts-helper';
import { test } from './server-fixture';
import { showEveryCheck } from './show-every-check';
import { setTheme } from './theme-helper';

// #1224: one page with the CI status of every tracked repo's default branch,
// read from GET /api/v1/main-branches (api/openapi.yaml: MainBranches).

const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

function row(
  fullName: string,
  status:
    | 'failed'
    | 'running'
    | 'passed'
    | 'cancelled'
    | 'awaiting_approval'
    | 'unknown'
    | 'none',
  overrides: Record<string, unknown> = {},
) {
  const forge = (overrides.forge as string | undefined) ?? 'github';
  const noCommit = status === 'none';
  return {
    forge,
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status,
    commit: noCommit
      ? null
      : {
          sha: 'd98f3c2',
          subject: `fix: change in ${fullName}`,
          author: 'sre-dev',
          committedAt: DEFAULT_COMMIT_AT,
        },
    failingJobs: status === 'failed' ? ['lint', 'e2e-playwright'] : [],
    finishedAt: status === 'running' || noCommit ? null : minutesAgo(12),
    durationSeconds: status === 'running' || noCommit ? null : 252,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    staleSince: null,
    ...overrides,
  };
}

// The page orders rows newest commit first (#2886), so a row left on this
// default commit time is staggered by its place in the list: the rows then keep
// the order a test wrote them in. A row given its own time keeps it.
const DEFAULT_COMMIT_AT = minutesAgo(30);

function snapshot(rows: ReturnType<typeof row>[]) {
  const branches = rows.map((b, i) =>
    b.commit?.committedAt === DEFAULT_COMMIT_AT
      ? { ...b, commit: { ...b.commit, committedAt: minutesAgo(30 + i) } }
      : b,
  );
  const count = (s: string) => branches.filter((b) => b.status === s).length;
  return mainBranchesBody({
    generatedAt: new Date().toISOString(),
    // As the server does: the rows' badges are named from this answer, not from
    // whether the dashboard read happened to land first.
    forges: [forgeHealth('github'), forgeHealth('forgejo')],
    counts: {
      failed: count('failed'),
      passed: count('passed'),
      running: count('running'),
      cancelled: count('cancelled'),
      awaitingApproval: count('awaiting_approval'),
      unknown: count('unknown'),
      none: count('none'),
      total: branches.length,
    },
    branches,
  });
}

const MIXED = [
  row('acme/ingress-controller', 'failed'),
  row('infra/homelab', 'failed', { forge: 'forgejo' }),
  row('alrayyes/forge-dashboard', 'running'),
  row('acme/auth-service', 'passed'),
  row('acme/billing', 'passed'),
  row('infra/wiki', 'none', { forge: 'forgejo', branch: 'master' }),
];

async function mock(
  page: Page,
  body: unknown | (() => unknown),
  // Answers the list with a 500 for as long as this says so.
  failing: () => boolean = () => false,
) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  // The list answer waits for the dashboard read of its document, so the page
  // never draws rows, swaps them for the first-refresh skeleton and draws
  // them again under a click (tests/first-refresh-gate-helper.ts).
  const gate = createFirstRefreshGate();
  page.on('request', (r) => {
    if (r.isNavigationRequest() && r.frame() === page.mainFrame())
      gate.newDocument();
  });
  // `*` so a query string still matches; the stream has its own route above.
  await page.route('**/api/v1/dashboard*', async (route: Route) => {
    await gate.trackDashboard(() =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            readIntervalSeconds: 60,
            forges: [forgeHealth('github'), forgeHealth('forgejo')],
            pullRequests: [],
            issues: [],
            repos: [],
            hiddenDrafts: 0,
            firstRefreshDone: true,
          }),
        ),
      }),
    );
  });
  await page.route('**/api/v1/main-branches', async (route: Route) => {
    await gate.wait();
    await twoFrames(page);
    if (failing()) {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":"boom"}',
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(typeof body === 'function' ? body() : body),
    });
  });
}

// The jobs behind a row, as the dashboard stream sends them. Records each
// subject the page watched so a test can say which repo the panel asked for.
const JOBS = [
  {
    name: 'lint',
    status: 'completed',
    conclusion: 'failure',
    url: 'https://example.com/acme/ingress-controller/actions/runs/1/jobs/1',
    startedAt: '2026-01-01T00:00:00Z',
    completedAt: '2026-01-01T00:01:05Z',
    failedStep: 'Run biome',
    excerpt: 'error: unused import',
  },
  {
    name: 'unit',
    status: 'completed',
    conclusion: 'success',
    url: 'https://example.com/acme/ingress-controller/actions/runs/1/jobs/2',
    startedAt: '2026-01-01T00:00:00Z',
    completedAt: '2026-01-01T00:00:42Z',
  },
  {
    name: 'e2e-playwright',
    status: 'completed',
    conclusion: 'skipped',
    url: '',
  },
];

async function mockChecks(page: Page, answer: Reply = JOBS) {
  const { asked } = await serveChecks(page, () => answer);

  return asked;
}

const dialog = (page: Page) => page.getByRole('dialog', { name: /pipeline/i });

const rows = (page: Page) => page.locator('[data-testid="main-branch-row"]');
const pill = (page: Page, name: RegExp | string) =>
  page.getByRole('button', { name });

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

test.describe('Main branches page (#1224, #1279)', () => {
  test('the nav links to it, first, in the header and the phone tab bar', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    const header = page.locator('.app-nav a[href="/"]');
    await expect(header).toHaveAttribute('aria-label', 'Branches');
    await expect(header).toHaveAttribute('aria-current', 'page');

    await page.setViewportSize({ width: 390, height: 844 });
    const tab = page.locator('.bottom-nav a[href="/"]');
    await expect(tab).toBeVisible();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    // Every tab still fits inside the bar.
    const tabs = page.locator('.bottom-nav a');
    for (let i = 0; i < (await tabs.count()); i++) {
      await expect
        .poll(async () => (await tabs.nth(i).boundingBox())?.x ?? -1, {
          message: `tab ${i} starts inside the bar`,
        })
        .toBeGreaterThanOrEqual(0);
      await expect
        .poll(
          async () => {
            const bar = await page.locator('.bottom-nav').boundingBox();
            const box = await tabs.nth(i).boundingBox();
            return (
              (box?.x ?? 999) + (box?.width ?? 999) - ((bar?.width ?? 0) + 0.5)
            );
          },
          { message: `tab ${i} ends inside the bar` },
        )
        .toBeLessThanOrEqual(0);
    }
  });

  test('is hidden from a signed-out visitor', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL });
    const anon = await context.newPage();
    await anon.goto('/');
    await expect(anon).toHaveURL(/login\.html/);
    await context.close();
  });

  test('orders rows the server sent unsorted, newest commit first (#2886)', async ({
    page,
  }) => {
    const passed = (name: string, minutes: number) =>
      row(name, 'passed', {
        commit: {
          sha: 'd98f3c2',
          subject: 'fix',
          author: 'sre-dev',
          committedAt: minutesAgo(minutes),
        },
      });
    await mock(
      page,
      snapshot([
        row('acme/b-none', 'none'),
        passed('acme/old', 90),
        passed('acme/new', 5),
      ]),
    );
    await page.goto('/');

    await expect(rows(page).locator('.mb-repo')).toHaveText([
      'acme/new',
      'acme/old',
      'acme/b-none',
    ]);
  });

  test('lists one row per repo with a summary and pill counts', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Main branches', level: 1 }),
    ).toHaveText('Main branches');
    await expect(rows(page)).toHaveCount(6);
    await expect(rows(page).locator('.mb-repo')).toHaveText([
      'acme/ingress-controller',
      'infra/homelab',
      'alrayyes/forge-dashboard',
      'acme/auth-service',
      'acme/billing',
      'infra/wiki',
    ]);
    // The nav and the pills carry the counts; no summary line repeats them.
    await expect(page.locator('#mb-summary')).toHaveCount(0);
    await expect(pill(page, /^All 6$/).first()).toBeVisible();
    await expect(pill(page, /^Failing 2$/)).toBeVisible();
    await expect(pill(page, /^Passing 2$/)).toBeVisible();
    await expect(pill(page, /^Running 1$/)).toBeVisible();
    await expect(pill(page, /^No pipeline 1$/)).toBeVisible();

    // Status is a word as well as an icon, and the row carries its commit.
    const first = rows(page).first();
    await expect(first.locator('.mb-status')).toContainText('Failed');
    await expect(first).toContainText('main');
    await expect(first).toContainText('d98f3c2');
    await expect(first).toContainText('fix: change in acme/ingress-controller');
    await expect(first).toContainText(
      'fix: change in acme/ingress-controller by sre-dev',
    );
    await expect(first).toContainText('lint');
    await expect(first).toContainText('e2e-playwright');
    await expect(first).toContainText('12 min ago (ran 4m 12s)');
    await expect(rows(page).nth(2).locator('.mb-status')).toContainText(
      'Running',
    );
    await expect(rows(page).nth(3).locator('.mb-status')).toContainText(
      'Passed',
    );
  });

  test('a row dates its run in a <time> with the same dismissible tip as the lists (#5868)', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    const first = rows(page).first();
    const when = first.locator('.mb-when .when-tip-host');
    await expect(when).toContainText('finished 12 min ago (ran 4m 12s)');
    const stamp = await when.locator('time').getAttribute('datetime');
    expect(Number.isNaN(Date.parse(stamp ?? ''))).toBe(false);

    await when.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(when).toBeFocused();
    const tip = when.locator('.when-tip');
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('Committed');
    await expect(tip).toContainText('Finished');
    await page.keyboard.press('Escape');
    await expect(tip).toBeHidden();
    await expect(when).toBeFocused();
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations).toEqual([]);
  });

  test('a pill lists only its status, and the filter is remembered across a reload', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    await pill(page, /^Failing 2$/).click();
    await expect(pill(page, /^Failing 2$/)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).locator('.mb-status')).toHaveText([
      /Failed/,
      /Failed/,
    ]);

    await page.reload();
    await expect(pill(page, /^Failing 2$/)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(rows(page)).toHaveCount(2);

    await pill(page, /^Passing 2$/).click();
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).first()).toContainText('acme/auth-service');
    await pill(page, /^Running 1$/).click();
    await expect(rows(page)).toHaveCount(1);
    await pill(page, /^No pipeline 1$/).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('infra/wiki');
  });

  test('the forge pill is the same badge the pull requests page uses (#1364)', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    try {
      for (const theme of ['light', 'dark']) {
        await setTheme(page, theme);
        await page.reload();
        await expect(rows(page)).toHaveCount(6);
        for (const [forge, repo, label] of [
          ['orange', 'infra/homelab', 'Forgejo'],
          ['slate', 'acme/auth-service', 'GitHub'],
        ]) {
          const badge = rows(page)
            .filter({ hasText: repo })
            .locator(`.forge-badge.tone-${forge}`);
          await expect(badge).toHaveText(label);
          // Resolve each token through a probe element so the comparison is
          // against what the browser computes, in the theme under test.
          const read = () =>
            badge.evaluate((el, f) => {
              const probe = (
                token: string,
                prop: 'color' | 'backgroundColor',
              ) => {
                const d = document.createElement('div');
                d.style[prop] = `var(${token})`;
                document.body.appendChild(d);
                const v = getComputedStyle(d)[prop];
                d.remove();
                return v;
              };
              const cs = getComputedStyle(el);
              const dot = getComputedStyle(el.querySelector('.dot') as Element);
              return {
                bg: [
                  cs.backgroundColor,
                  probe(`--tone-${f}-bg`, 'backgroundColor'),
                ],
                fg: [cs.color, probe(`--tone-${f}`, 'color')],
                dot: [
                  dot.backgroundColor,
                  probe(`--tone-${f}`, 'backgroundColor'),
                ],
              };
            }, forge);
          await expect
            .poll(
              async () => {
                const got = await read();
                return {
                  background: got.bg[0] === got.bg[1],
                  text: got.fg[0] === got.fg[1],
                  dot: got.dot[0] === got.dot[1],
                };
              },
              { message: `${theme} ${forge} badge matches its tokens` },
            )
            .toEqual({ background: true, text: true, dot: true });
        }
      }
    } finally {
      await setTheme(page, 'light');
    }
  });

  test('the forge toggle and the search narrow the list further, and are remembered', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    await pill(page, /^Forgejo 2$/).click();
    await expect(rows(page)).toHaveCount(2);
    await pill(page, /^Failing \d/).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('infra/homelab');
    // Each group counts what the other one keeps (#5540): status All is
    // Forgejo's two rows, forge All the two failing ones.
    await pill(page, /^All 2$/)
      .first()
      .click();
    await pill(page, /^All 6$/).click();
    await page.getByRole('searchbox', { name: /search/i }).fill('billing');
    await expect(rows(page)).toHaveCount(1);
    // The search reaches the server 500 ms after the last key. A reload before
    // that races the next page's read of the server copy (a product gap,
    // https://github.com/alrayyes/forge-dashboard/issues/1760), so wait.
    await expect
      .poll(async () =>
        JSON.stringify(
          await (
            await page.request.get('/api/v1/settings/filter-state')
          ).json(),
        ),
      )
      .toContain('billing');
    await page.reload();
    await expect(page.getByRole('searchbox', { name: /search/i })).toHaveValue(
      'billing',
    );
    await expect(rows(page)).toHaveCount(1);
    // Search also matches the commit author and a failing job.
    await page.getByRole('searchbox', { name: /search/i }).fill('e2e-play');
    await expect(rows(page)).toHaveCount(2);
  });

  test('the status pill opens the pipeline panel with the run jobs, nothing navigates away, and the open panel has no axe violations in light and dark, desktop and 390px', async ({
    page,
  }) => {
    await showEveryCheck(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await mock(page, snapshot(MIXED));
    const asked = await mockChecks(page);
    await page.goto('/');
    const failed = rows(page).first();
    const pill = failed.getByRole('button', PIPELINE);
    // The row is watched live, so the pill carries the job counts beside it.
    await expect(pill).toContainText('Failed');
    await expect(page.getByRole('button', { name: /re-run/i })).toHaveCount(0);

    await pill.click();
    const panel = dialog(page);
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    // Listed once, when the page loaded; opening the panel asks for nothing.
    expect(
      asked.filter((s) => s.fullName === 'acme/ingress-controller'),
    ).toEqual([
      {
        kind: 'main_branch',
        forge: 'github',
        fullName: 'acme/ingress-controller',
      },
    ]);
    await expect(panel).toContainText('acme/ingress-controller');
    const checks = panel.getByRole('listitem');
    await expect(checks).toHaveCount(3);
    await expect(checks.nth(0)).toContainText('lint');
    await expect(checks.nth(0)).toContainText('Failed');
    await expect(checks.nth(0)).toContainText('1m 5s');
    await expect(checks.nth(0)).toContainText('Failed step: Run biome');
    await expect(checks.nth(1)).toContainText('Passed');
    await expect(checks.nth(2)).toContainText('Skipped');
    // A skipped job, and one with no page, have no link.
    await expect(
      panel.getByRole('link', {
        name: checkLinkName('Open check page', 'lint'),
        exact: true,
      }),
    ).toHaveCount(1);
    await expect(
      panel.getByRole('link', {
        name: checkLinkName('Open check page', 'e2e-playwright'),
        exact: true,
      }),
    ).toHaveCount(0);

    // The panel is already open in light at 1280px; scan it, then the phone
    // width, then reload in dark and scan both again.
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') {
        await setTheme(page, theme);
        await page.reload();
        await rows(page).first().getByRole('button', PIPELINE).click();
        await expect(dialog(page).getByRole('listitem')).toHaveCount(3);
      }
      for (const size of [
        { width: 1280, height: 900 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(size);
        expect(
          (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
            .violations,
        ).toEqual([]);
        await expect
          .poll(
            async () => {
              const box = await dialog(page).boundingBox();
              return (box?.x ?? -1) + (box?.width ?? 0);
            },
            { message: `${theme} dialog fits ${size.width}px` },
          )
          .toBeLessThanOrEqual(size.width);
      }
    }
    await setTheme(page, 'light');
  });

  // The row's live pill is only as good as the stream behind it. While the
  // stream is down the row reads the refresh again; it folds live once the
  // stream lists it. (row-watcher.test.ts pins the fallback.)
  test('a row reads the refresh while the stream is down and folds live again after', async ({
    page,
  }) => {
    await page.clock.install();
    await mock(page, snapshot([row('acme/ingress-controller', 'running')]));
    const passed = [
      { name: 'unit', status: 'completed', conclusion: 'success', url: '' },
    ];
    const feed = await serveChecks(page, () => passed);
    await page.goto('/');
    const first = rows(page).first();
    await expect(first).toContainText('Passed');
    await feed.idle();

    await closeStream(page);
    feed.forget();
    await expect(first).toContainText('Running');

    await page.clock.runFor(3000);
    await expect(first).toContainText('Passed');

    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });

  test('the panel links to the run on the forge in a new tab, and the failing jobs list is gone', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await mockChecks(page);
    await page.goto('/');
    const failed = rows(page).first();
    await expect(
      failed.getByRole('button', { name: /failing jobs/i }),
    ).toHaveCount(0);
    await failed.getByRole('button', PIPELINE).click();

    const run = dialog(page).getByRole('link', {
      name: /open run on github/i,
    });
    await expect(run).toHaveAttribute(
      'href',
      'https://example.com/acme/ingress-controller/actions/runs/1',
    );
    await expect(run).toHaveAttribute('target', '_blank');
    await expect(run).toHaveAttribute('rel', /noopener/);
    await expect(run).toHaveAccessibleName(/opens in a new tab/);
  });

  test('the repo link opens in a new tab and says so', async ({ page }) => {
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    const link = rows(page).first().locator('a.mb-repo');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expect(link).toHaveAccessibleName(/opens in a new tab/);
    // The name starts with the words on screen (WCAG 2.5.3).
    await expect(link).toHaveAccessibleName(/acme\/ingress-controller/);
  });

  test('every row with a pipeline has a pill button named for its status, and there is no Show output', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    await expect(rows(page)).toHaveCount(6);
    await expect(page.getByText('Show output')).toHaveCount(0);
    await expect(page.locator('.mb-action, .mb-actions')).toHaveCount(0);
    for (const [n, word] of [
      [0, 'Failed'],
      [2, 'Running'],
      [3, 'Passed'],
    ] as const) {
      const control = rows(page).nth(n).locator('.ci-slot .ci-pill');
      await expect(control).toHaveAccessibleName(new RegExp(`^${word}\\b`));
      expect(await control.evaluate((el) => el.tagName)).toBe('BUTTON');
    }
  });

  test('a failed job on a branch has the same Copy output button as a pull request', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await mock(page, snapshot(MIXED));
    await mockChecks(page, [{ ...JOBS[0], jobId: 11 }, JOBS[1]]);
    await page.route('**/api/v1/checks/log*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ text: 'whole log\n', truncated: false }),
      }),
    );
    await page.goto('/');
    await rows(page).first().getByRole('button', PIPELINE).click();

    await dialog(page)
      .getByRole('button', { name: 'Copy output: lint' })
      .click();

    await expect(
      dialog(page).locator('.pipeline-check-copy-status'),
    ).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      'whole log\n',
    );
    await expect(
      dialog(page).getByRole('button', { name: 'Copy output: unit' }),
    ).toHaveCount(0);
  });

  test('a row with a status but no run URL still opens the panel, without a run link', async ({
    page,
  }) => {
    await showEveryCheck(page);
    await mock(
      page,
      snapshot([row('acme/failed-blank', 'failed', { runUrl: '' })]),
    );
    // Jobs with no page of their own name no run either.
    await mockChecks(
      page,
      JOBS.map((job) => ({ ...job, url: '' })),
    );
    await page.goto('/');
    await expect(page.locator('a[href=""]')).toHaveCount(0);
    await rows(page).first().getByRole('button', PIPELINE).click();
    await expect(dialog(page).getByRole('listitem')).toHaveCount(3);
    await expect(
      dialog(page).getByRole('link', { name: /open run on/i }),
    ).toHaveCount(0);
  });

  test('a row with no run URL links to the run its jobs name', async ({
    page,
  }) => {
    await mock(
      page,
      snapshot([row('acme/failed-blank', 'failed', { runUrl: '' })]),
    );
    await mockChecks(page);
    await page.goto('/');
    await rows(page).first().getByRole('button', PIPELINE).click();
    await expect(
      dialog(page).getByRole('link', { name: /open run on/i }),
    ).toHaveAttribute(
      'href',
      'https://example.com/acme/ingress-controller/actions/runs/1',
    );
  });

  test('a failed read of the jobs says so, offers Retry and recovers', async ({
    page,
  }) => {
    await showEveryCheck(page);
    await mock(page, snapshot(MIXED));
    const { asked } = await serveChecks(page, (_, call) =>
      call === 1 ? { error: 'token cannot read checks' } : JOBS,
    );
    await page.goto('/');
    await rows(page).first().getByRole('button', PIPELINE).click();
    const alert = dialog(page).getByRole('alert');
    await expect(alert).toContainText('token cannot read checks');

    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(dialog(page).getByRole('listitem')).toHaveCount(3);
    // The row was listed when the page loaded, and Retry asks for it again.
    expect(
      asked.filter((s) => s.fullName === 'acme/ingress-controller'),
    ).toHaveLength(2);
  });

  test('two jobs with the same name and no page both list', async ({
    page,
  }) => {
    await showEveryCheck(page);
    await mock(page, snapshot(MIXED));
    await mockChecks(page, [
      { name: 'build', status: 'completed', conclusion: 'success', url: '' },
      { name: 'build', status: 'completed', conclusion: 'failure', url: '' },
    ]);
    await page.goto('/');
    await rows(page).first().getByRole('button', PIPELINE).click();
    await expect(dialog(page).getByRole('listitem')).toHaveCount(2);
  });

  test('a rate-limited read shows the server sentence and Retry', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await mockChecks(page, {
      error: 'github rate limit exceeded, resets in 12 minutes',
    });
    await page.goto('/');
    await rows(page).first().getByRole('button', PIPELINE).click();
    const alert = dialog(page).getByRole('alert');
    await expect(alert).toContainText('rate limit exceeded, resets in 12');
    await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible();
  });

  test('an answer that arrives after the panel moved on is not drawn', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    // The first row's answer is held back until the second row's has drawn.
    let releaseSlow: () => void = () => {};
    const slowHeld = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });
    const { idle } = await serveChecks(page, async (subject) => {
      const slow = subject.fullName.includes('ingress');
      if (slow) await slowHeld;
      return [
        {
          name: slow ? 'from-the-first-row' : 'from-the-second-row',
          status: 'completed',
          conclusion: 'success',
          url: '',
        },
      ];
    });
    await page.goto('/');
    await rows(page).first().getByRole('button', PIPELINE).click();
    await dialog(page).getByRole('button', { name: /close/i }).click();
    await expect(dialog(page)).toBeHidden();

    await rows(page).nth(2).getByRole('button', PIPELINE).click();
    await expect(dialog(page)).toContainText('from-the-second-row');

    releaseSlow();
    await idle();
    // Two frames after the late answer, when a draw would have happened.
    await twoFrames(page);
    await expect(dialog(page)).toContainText('from-the-second-row');
    await expect(dialog(page)).not.toContainText('from-the-first-row');
  });

  test('a branch with no jobs says so in the panel', async ({ page }) => {
    await mock(page, snapshot(MIXED));
    await mockChecks(page, []);
    await page.goto('/');
    await rows(page).first().getByRole('button', PIPELINE).click();
    await expect(dialog(page)).toContainText('No jobs were found');
  });

  test('the pill opens from the keyboard, Escape closes the panel and focus returns to the pill', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await mockChecks(page);
    await page.goto('/');
    const pill = rows(page).first().locator('.ci-slot .ci-pill');
    await pill.focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(pill).toBeFocused();
  });

  // A browser that does not focus a button on click (Safari) leaves nothing
  // for the dialog to restore, so the panel hands focus back itself. A click
  // dispatched from script focuses nothing, which is the same situation.
  test('focus returns to the pill even when the click never focused it', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await mockChecks(page);
    await page.goto('/');
    const pill = rows(page).first().locator('.ci-slot .ci-pill');
    await pill.evaluate((el) => (el as HTMLElement).click());
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(pill).toBeFocused();
  });

  test('the close button returns focus to the pill too', async ({ page }) => {
    await mock(page, snapshot(MIXED));
    await mockChecks(page);
    await page.goto('/');
    const pill = rows(page).nth(2).locator('.ci-slot .ci-pill');
    await pill.click();
    await dialog(page).getByRole('button', { name: /close/i }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(pill).toBeFocused();
  });

  test('the status pill is the pull request board pill: 24px on desktop, 44px on a phone', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    const pill = rows(page).first().locator('.ci-slot .ci-pill');
    await expect(pill).toBeVisible();
    await expect
      .poll(async () => (await pill.boundingBox())?.height ?? 0, {
        message: 'status pill is 24px tall on desktop',
      })
      .toBeGreaterThanOrEqual(24);
    for (const n of [0, 2, 3]) {
      await expect
        .poll(
          async () =>
            (await rows(page).nth(n).locator('.ci-slot .ci-pill').boundingBox())
              ?.width ?? 0,
          { message: `row ${n} status pill is 24px wide on desktop` },
        )
        .toBeGreaterThanOrEqual(24);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(async () => (await pill.boundingBox())?.height ?? 0, {
        message: 'status pill is 44px tall on a phone',
      })
      .toBeGreaterThanOrEqual(44);
  });

  test('a repo with no pipeline says no run was found and has no commit to show', async ({
    page,
  }) => {
    await mock(
      page,
      snapshot([row('infra/wiki', 'none', { forge: 'forgejo' })]),
    );
    await page.goto('/');
    const only = rows(page).first();
    await expect(only.locator('.mb-status')).toContainText('No pipeline');
    await expect(only.getByRole('button', PIPELINE)).toHaveCount(0);
    await expect(only.locator('.mb-status a, .mb-status button')).toHaveCount(
      0,
    );
    await expect(only).toContainText('No run was found');
  });

  test('rows saved by the last run say the app is starting, not that the forge is down', async ({
    page,
  }) => {
    const stale = { staleSince: minutesAgo(11) };
    await mock(page, {
      ...snapshot([row('acme/a', 'passed', stale)]),
      forges: [forgeHealth('github', { reachable: false, starting: true })],
    });
    await page.goto('/');
    await expect(page.locator('[data-testid="starting-banner"]')).toContainText(
      /starting up/i,
    );
    await expect(page.locator('[data-testid="stale-banner"]')).toHaveCount(0);
    await expect(page.locator('#unreachable-banner')).toHaveCount(0);
    await expect(page.locator('body')).not.toContainText(/can't be read/i);
  });

  test('stale rows sit under one banner and offer nothing to write', async ({
    page,
  }) => {
    const stale = { staleSince: minutesAgo(11) };
    await mock(
      page,
      snapshot([
        row('acme/a', 'failed', stale),
        row('acme/b', 'passed', stale),
        row('infra/c', 'passed', { forge: 'forgejo' }),
      ]),
    );
    await page.goto('/');
    await expect(page.locator('[data-testid="stale-banner"]')).toHaveCount(1);
    await expect(page.locator('[data-testid="stale-banner"]')).toContainText(
      /last known status/i,
    );
    await expect(rows(page).locator('.mb-stale')).toHaveText([
      'stale',
      'stale',
    ]);
    await expect(page.getByRole('button', { name: /re-run/i })).toHaveCount(0);
  });

  test('a forge that is down gets the banner the other pages use (#7196)', async ({
    page,
  }) => {
    const stale = { staleSince: minutesAgo(11) };
    let down = true;
    await mock(page, () =>
      down
        ? {
            ...snapshot([
              row('acme/a', 'passed', stale),
              row('infra/c', 'passed', { forge: 'forgejo' }),
            ]),
            forges: [
              forgeHealth('github', { reachable: false, ...stale }),
              forgeHealth('forgejo'),
            ],
          }
        : snapshot([row('acme/a', 'passed')]),
    );
    await page.route('**/api/v1/dashboard/refresh', (route) => {
      down = false;
      const now = new Date().toISOString();
      const none = {
        total: 0,
        running: 0,
        queued: 0,
        failed: 0,
        passed: 0,
        cancelled: 0,
        noChecks: 0,
        awaitingApproval: 0,
        behindBase: 0,
        inConflict: 0,
      };
      const branchPage = { generatedAt: now, forges: [], branches: [] };
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: now,
            readIntervalSeconds: 60,
            forges: [forgeHealth('github'), forgeHealth('forgejo')],
            pullRequests: [],
            issues: [],
            repos: [],
            hiddenDrafts: 0,
            hiddenDraftsByPage: { pullRequests: 0, releases: 0, bots: 0 },
            hiddenDraftsByKind: { regular: 0, dependency: 0, release: 0 },
            navCounts: {
              pullRequests: none,
              issues: { total: 0 },
              releases: none,
              bots: none,
            },
            countsByKind: {
              regular: none,
              dependency: none,
              release: none,
              issues: { total: 0 },
            },
            mainBranches: branchPage,
            mainBranchPage: branchPage,
            autoMerged: [],
            queuedActions: [],
            recentlyStarted: false,
            firstRefreshDone: true,
            hideDependencyDashboard: false,
            ignoredTitlesSet: false,
          }),
        ),
      });
    });
    await page.goto('/');

    const banner = page.locator('#unreachable-banner');
    await expect(banner).toContainText('GitHub');
    await expect(page.locator('[data-testid="stale-banner"]')).toHaveCount(0);
    await expect(rows(page).locator('.mb-stale')).toHaveText(['stale']);

    await banner.getByRole('button', { name: 'Retry' }).click();
    await expect(banner).toHaveCount(0);
  });

  test('says so when every default branch is passing', async ({ page }) => {
    await mock(
      page,
      snapshot([row('acme/a', 'passed'), row('infra/b', 'passed')]),
    );
    await page.goto('/');
    await expect(page.locator('[data-testid="all-green"]')).toContainText(
      /every default branch is passing/i,
    );
    await expect(rows(page)).toHaveCount(2);
  });

  test('says what matched nothing, and Clear filters still undoes it', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    await page.getByRole('searchbox', { name: /search/i }).fill('zzz-nothing');
    await expect(rows(page)).toHaveCount(0);
    await expect(page.locator('[data-testid="no-match"]')).toContainText(
      /no branches match these filters/i,
    );
    await page.getByRole('button', { name: /clear filters/i }).click();
    await expect(rows(page)).toHaveCount(6);
    await expect(page.getByRole('searchbox', { name: /search/i })).toHaveValue(
      '',
    );
  });

  test('says there are no tracked repositories when the read is empty', async ({
    page,
  }) => {
    await mock(page, snapshot([]));
    await page.goto('/');
    await expect(page.locator('[data-testid="no-repos"]')).toBeVisible();
  });

  test('a failed read shows an error with a retry that recovers', async ({
    page,
  }) => {
    let fail = true;
    // Behind the same dashboard gate as every other test.
    await mock(page, snapshot(MIXED), () => fail);
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText(
      'The backend answered with an error (500).',
    );
    fail = false;
    await page.getByRole('button', { name: /retry/i }).click();
    await expect(rows(page)).toHaveCount(6);
  });

  test('has no axe violations in light and dark, desktop and 390px, and no horizontal scroll', async ({
    page,
  }) => {
    const stale = { staleSince: minutesAgo(11) };
    await mock(page, snapshot([...MIXED, row('acme/stale', 'failed', stale)]));
    await page.goto('/');
    await expect(rows(page)).toHaveCount(7);

    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      await page.reload();
      await expect(rows(page)).toHaveCount(7);
      for (const size of [
        { width: 1280, height: 900 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(size);
        expect(
          (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
            .violations,
        ).toEqual([]);
        await expect
          .poll(
            () =>
              page.evaluate(
                () =>
                  document.documentElement.scrollWidth -
                  document.documentElement.clientWidth,
              ),
            { message: `${theme} page does not overflow at ${size.width}px` },
          )
          .toBeLessThanOrEqual(0);
      }
    }
    await setTheme(page, 'light');
  });

  test('on a phone each row is a card with a primary action at least 44px tall', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const failed = rows(page).first();
    await expect(failed).toBeVisible();
    const control = failed.locator('.ci-slot .ci-pill');
    await expect
      .poll(async () => (await control.boundingBox())?.height ?? 0, {
        message: 'phone control is at least 44px tall',
      })
      .toBeGreaterThanOrEqual(44);
    // A filter pill is drawn 32px high with a 44px hit area (#4279).
    // On a phone the pills sit in the Filters sheet (#6820).
    await page.getByRole('button', { name: /^Filters/ }).click();
    const filter = pill(page, /^Failing \d/);
    await expect
      .poll(async () => (await filter.boundingBox())?.height ?? 0)
      .toBe(32);
    expect(
      await filter.evaluate((p) => {
        const r = p.getBoundingClientRect();
        const x = r.left + r.width / 2;
        return [r.top - 5, r.bottom + 5].every(
          (y) => document.elementFromPoint(x, y) === p,
        );
      }),
    ).toBe(true);
  });

  // #1563 slice 4: the row's CI status is a state (running) or an outcome
  // (failed, passed) in one fixed slot with the pull request row's glyphs and
  // colours. "No pipeline" is neither, so it is a quiet outlined note.
  // https://github.com/alrayyes/forge-dashboard/issues/1563
  const slotOf = (page: Page, n: number) =>
    rows(page).nth(n).locator('.ci-slot');

  test('failed, running and passed share one slot box, with the pull request row glyphs', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await expect(rows(page)).toHaveCount(6);
    const cases = [
      { n: 0, word: 'Failed', cls: 'failure', glyph: 'cross' },
      { n: 2, word: 'Running', cls: 'pending', glyph: 'arc' },
      { n: 3, word: 'Passed', cls: 'success', glyph: 'check' },
    ];
    for (const c of cases) {
      const pill = slotOf(page, c.n).locator('.ci-pill');
      await expect(
        pill.locator('.ci-label:not(.ci-label-over) .ci-word'),
      ).toHaveText(c.word);
      await expect(pill).toHaveAccessibleName(new RegExp(`^${c.word}\\b`));
      await expect(pill).toHaveClass(new RegExp(`\\b${c.cls}\\b`));
      await expect(
        pill.locator(
          `.ci-label:not(.ci-label-over) svg[data-glyph="${c.glyph}"]`,
        ),
      ).toBeAttached();
      await expect(pill.locator('.dot')).toHaveCount(0);
    }
    const readBoxes = async () => {
      const slots = [];
      const pills = [];
      for (const c of cases) {
        slots.push(await slotOf(page, c.n).boundingBox());
        pills.push(await slotOf(page, c.n).locator('.ci-pill').boundingBox());
      }
      const card = await rows(page).first().boundingBox();
      return { slots, pills, card };
    };
    // Same size in every state; the slot sits top right of its card.
    await expect
      .poll(
        async () => {
          const { slots } = await readBoxes();
          return new Set(slots.map((b) => `${b?.width}x${b?.height}`)).size;
        },
        { message: 'every state shares one slot size' },
      )
      .toBe(1);
    await expect
      .poll(
        async () => {
          const { pills } = await readBoxes();
          return new Set(pills.map((b) => `${b?.width}x${b?.height}`)).size;
        },
        { message: 'every state shares one pill size' },
      )
      .toBe(1);
    await expect
      .poll(
        async () => {
          const { slots, card } = await readBoxes();
          return (
            (slots[0]?.x ?? 0) +
            (slots[0]?.width ?? 0) -
            ((card?.x ?? 0) + (card?.width ?? 0) - 24)
          );
        },
        { message: 'the slot sits at the right edge of its card' },
      )
      .toBeGreaterThan(0);
    await expect
      .poll(
        async () => {
          const { slots, card } = await readBoxes();
          return (slots[0]?.y ?? 0) - ((card?.y ?? 0) + 24);
        },
        { message: 'the slot sits at the top of its card' },
      )
      .toBeLessThan(0);
  });

  test('a cancelled branch says Cancelled in words, links its run, and is not counted as failing (#1950)', async ({
    page,
  }) => {
    await mock(
      page,
      snapshot([
        row('acme/superseded', 'cancelled'),
        row('acme/broken', 'failed'),
      ]),
    );
    await page.goto('/');
    await expect(rows(page)).toHaveCount(2);

    const cancelled = rows(page).filter({ hasText: 'acme/superseded' });
    const control = cancelled.getByRole('button', PIPELINE);
    await expect(
      control.locator('.ci-label:not(.ci-label-over) .ci-word'),
    ).toHaveText('Cancelled');
    await expect(
      control.locator('.ci-label:not(.ci-label-over) svg[data-glyph="stop"]'),
    ).toBeAttached();

    await expect(pill(page, /^Failing \d/)).toContainText('1');
    await expect(pill(page, /^Cancelled \d/)).toContainText('1');
    await pill(page, /^Cancelled \d/).click();
    await expect(rows(page)).toHaveCount(1);

    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      await page.reload();
      await expect(rows(page)).toHaveCount(1);
      expect(
        (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
          .violations,
      ).toEqual([]);
    }
    await setTheme(page, 'light');
  });

  test('a branch whose runs are held for approval says so in words, with the pause glyph, and is filterable (#2024)', async ({
    page,
  }) => {
    await mock(
      page,
      snapshot([
        row('acme/held', 'awaiting_approval'),
        row('acme/ok', 'passed'),
        row('acme/broken', 'failed'),
      ]),
    );
    await page.goto('/');
    await expect(rows(page)).toHaveCount(3);

    const held = rows(page).filter({ hasText: 'acme/held' });
    const control = held.getByRole('button', PIPELINE);
    // The short word fits the track; the whole phrase is in the name.
    await expect(
      control.locator('.ci-label:not(.ci-label-over) .ci-word'),
    ).toHaveText('Approval');
    await expect(control).toHaveAccessibleName('Approval Waiting for approval');
    await expect(control).toHaveClass(/\bawaiting\b/);
    await expect(
      control.locator('.ci-label:not(.ci-label-over) svg[data-glyph="pause"]'),
    ).toBeAttached();

    await expect(pill(page, /^Waiting for approval \d/)).toContainText('1');
    await expect(pill(page, /^Failing \d/)).toContainText('1');
    await pill(page, /^Waiting for approval \d/).click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('acme/held');

    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      await page.reload();
      await expect(rows(page)).toHaveCount(1);
      expect(
        (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
          .violations,
      ).toEqual([]);
    }
    await setTheme(page, 'light');
  });

  test('a branch with an unknown job reads Unknown, with its own filter pill (#4063)', async ({
    page,
  }) => {
    await mock(
      page,
      snapshot([
        row('acme/odd', 'unknown'),
        row('acme/ok', 'passed'),
        row('acme/going', 'running'),
      ]),
    );
    await page.goto('/');
    await expect(rows(page)).toHaveCount(3);

    const odd = rows(page).filter({ hasText: 'acme/odd' });
    const control = odd.getByRole('button', PIPELINE);
    await expect(
      control.locator('.ci-label:not(.ci-label-over) .ci-word'),
    ).toHaveText('Unknown');
    await expect(
      control.locator(
        '.ci-label:not(.ci-label-over) svg[data-glyph="question"]',
      ),
    ).toBeAttached();

    // The advisories group has an Unknown pill of its own.
    const unknown = page
      .getByRole('group', { name: 'Status', exact: true })
      .getByRole('button', { name: /^Unknown \d/ });
    await expect(unknown).toContainText('1');
    await expect(pill(page, /^Running \d/)).toContainText('1');
    await unknown.click();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).first()).toContainText('acme/odd');

    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      await page.reload();
      await expect(rows(page)).toHaveCount(1);
      expect(
        (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze())
          .violations,
      ).toEqual([]);
    }
    await setTheme(page, 'light');
  });

  test('the repo link carries the full owner/name as hover text (#1961)', async ({
    page,
  }) => {
    await mock(page, snapshot([row('alrayyes/forge-dashboard', 'passed')]));
    await page.goto('/');
    await expect(rows(page).locator('.mb-repo')).toHaveAttribute(
      'title',
      'alrayyes/forge-dashboard',
    );
  });

  test('No pipeline is a quiet outlined note, neither a state nor an outcome', async ({
    page,
  }) => {
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    const note = slotOf(page, 5).locator('.attr-chip');
    await expect(note).toHaveText('No pipeline');
    await expect(slotOf(page, 5).locator('.ci-pill')).toHaveCount(0);
    const readStyle = () =>
      note.evaluate((el) => {
        const s = getComputedStyle(el);
        const probe = document.createElement('span');
        const states = ['--good', '--warning', '--critical', '--queued'].map(
          (t) => {
            probe.style.color = `var(${t})`;
            document.body.appendChild(probe);
            const v = getComputedStyle(probe).color;
            probe.remove();
            return v;
          },
        );
        return {
          background: s.backgroundColor,
          border: s.borderTopWidth,
          animation: s.animationName,
          isState: states.includes(s.color),
        };
      });
    // Right edge on the slot's right edge, as tall as the pills.
    const readNoteBoxes = async () => ({
      slotBox: await slotOf(page, 5).boundingBox(),
      noteBox: await note.boundingBox(),
      pillBox: await slotOf(page, 0).locator('.ci-pill').boundingBox(),
    });
    await expect
      .poll(
        async () => {
          const { slotBox, noteBox } = await readNoteBoxes();
          return Math.abs(
            (noteBox?.x ?? 0) +
              (noteBox?.width ?? 0) -
              ((slotBox?.x ?? 0) + (slotBox?.width ?? 0)),
          );
        },
        { message: 'the note ends on the slot right edge' },
      )
      .toBeLessThan(0.5);
    await expect
      .poll(
        async () => {
          const { noteBox, pillBox } = await readNoteBoxes();
          return noteBox?.height === pillBox?.height;
        },
        { message: 'the note is as tall as the pills' },
      )
      .toBe(true);
    await expect.poll(readStyle).toEqual({
      background: 'rgba(0, 0, 0, 0)',
      border: '1px',
      animation: 'none',
      isState: false,
    });
  });

  test('the running glyph keeps still under reduced motion', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mock(page, snapshot(MIXED));
    await page.goto('/');
    const pill = slotOf(page, 2).locator('.ci-pill');
    await expect(
      pill.locator('.ci-label:not(.ci-label-over) svg[data-glyph="arc"]'),
    ).toBeHidden();
    await expect(
      pill.locator('.ci-label:not(.ci-label-over) svg[data-glyph="clock"]'),
    ).toBeVisible();
    const playing = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === 'running')
        .map((a) => a.id),
    );
    expect(playing).toEqual([]);
  });

  test(`the slot at 360px has no overflow and passes axe in light and dark mode`, async ({
    page,
  }) => {
    for (const theme of ['light', 'dark']) {
      await test.step(`${theme}`, async () => {
        await mock(page, snapshot(MIXED));

        await page.setViewportSize({ width: 360, height: 800 });

        await page.goto('/');

        await setTheme(page, theme);

        await page.reload();

        await expect(rows(page)).toHaveCount(6);

        await expect
          .poll(
            () =>
              page.evaluate(
                () => document.documentElement.scrollWidth - window.innerWidth,
              ),
            { message: `${theme} page does not overflow at 360px` },
          )
          .toBeLessThanOrEqual(0);

        const readCardAndSlot = async () => ({
          card: await rows(page).first().boundingBox(),
          slot: await slotOf(page, 0).boundingBox(),
        });

        await expect
          .poll(
            async () => {
              const { card, slot } = await readCardAndSlot();
              return (
                (slot?.x ?? 0) +
                (slot?.width ?? 0) -
                ((card?.x ?? 0) + (card?.width ?? 0) + 1)
              );
            },
            { message: `${theme} slot stays inside its card` },
          )
          .toBeLessThanOrEqual(0);

        await expect
          .poll(
            async () => {
              const { card, slot } = await readCardAndSlot();
              return (slot?.y ?? 0) - ((card?.y ?? 0) + 24);
            },
            { message: `${theme} slot sits at the top of its card` },
          )
          .toBeLessThan(0);

        const results = await new AxeBuilder({ page })
          .withTags([...AXE_TAGS, 'wcag22aa'])
          .analyze();

        expect(results.violations).toEqual([]);

        await setTheme(page, 'light');
      });
    }
  });
});

// Refresh asks the server to read the forge, not just to hand over what it
// already holds (#7125).
test('Refresh reads the forge, then the list, and locks through the cooldown', async ({
  page,
}) => {
  const calls: string[] = [];
  const noDrafts = { pullRequests: 0, releases: 0, bots: 0, issues: 0 };
  let status = 200;
  await mock(page, () => {
    calls.push('list');
    return snapshot([row('acme/billing', 'passed')]);
  });
  await page.route('**/api/v1/dashboard/refresh', (route: Route) => {
    calls.push('refresh');
    return route.fulfill({
      status,
      headers: status === 200 ? { 'Retry-After': '30' } : {},
      contentType: 'application/json',
      body: JSON.stringify(
        status === 200
          ? dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github')],
              pullRequests: [],
              issues: [],
              repos: [],
              hiddenDrafts: 0,
              firstRefreshDone: true,
              readIntervalSeconds: 60,
              autoMerged: [],
              queuedActions: [],
              recentlyStarted: false,
              hideDependencyDashboard: true,
              ignoredTitlesSet: false,
              ...countFields(navCountsFor([], 0)),
              ...draftFields(noDrafts),
              ...branchFields(mainBranchPageOf([])),
            })
          : { error: 'boom' },
      ),
    });
  });
  await page.goto('/main-branches.html');
  const button = page.getByRole('button', { name: 'Refresh now' });
  await expect.poll(() => calls).toEqual(['list']);

  status = 500;
  await button.click();
  await expect(page.getByTestId('refresh-error')).toHaveText(
    'Could not refresh: backend answered 500',
  );
  await expect(button).not.toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('main-branch-row')).toHaveCount(1);
  expect(calls).toEqual(['list', 'refresh']);

  status = 200;
  await button.click();
  await expect.poll(() => calls.slice(-2)).toEqual(['refresh', 'list']);
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByTestId('refresh-error')).toBeHidden();
  // A press inside the cooldown asks nothing.
  const asked = calls.length;
  await button.click({ force: true });
  await page.waitForTimeout(200);
  expect(calls).toHaveLength(asked);
});
