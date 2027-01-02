import * as checksFeed from '../../../../tests/checks-feed-helper';
import { PIPELINE } from '../../../../tests/ci-pill-name-helper';
import { pullRequestDetailsBody } from '../../../../tests/details-body-helper';
import { fullPullRequest } from '../../../../tests/full-rows-helper';
import { mainBranchesBody } from '../../../../tests/main-branches-body-helper';
import { rateLimit } from '../../../../tests/rate-limit-mock';
import { emptyDetails } from '../data/pull-dashboard-fixture';
import { beforeOpening, board, forgeHealth } from './moved-spec-server';
import {
  expect,
  type Locator,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/forge-odd-ids.spec.ts (#5931): the real pages are
// mounted over a stand-in server.

const serveChecks = onHarness(checksFeed.serveChecks);

test.beforeEach(async ({ page }) => {
  await beforeOpening(page);
  // The e2e server answered these; no test here is about them.
  await page.route('**/api/v1/forge-notifications', (route: Route) =>
    route.fulfill({ json: { forgejo: 'off', notifications: [] } }),
  );
});

// A forge id comes from the server. One named like an inherited object key
// (`constructor`, `__proto__`) is a forge nobody described: its badge names
// the id, carries no colour class, and no page renders a function's source.
// https://github.com/alrayyes/forge-dashboard/issues/4179

const IDS = ['constructor', '__proto__'];
// Rows sort by repo name, and the webhooks badge has a leading space.
const IDS_ANY_ORDER = [
  /^\s*(__proto__|constructor)$/,
  /^\s*(__proto__|constructor)$/,
];

// Capabilities with no label, so the page has nothing to name the forge by,
// and the tone the server sends for a forge it has no entry for.
const unlabelled = (forge: string, over: Record<string, unknown> = {}) =>
  forgeHealth('github', {
    forge,
    capabilities: {
      ...forgeHealth('github').capabilities,
      label: '',
      shortLabel: '',
      badgeTone: 'unknown',
      advisorySource: 'dependabot',
      advisorySourceLabel: 'Dependabot',
    },
    ...over,
  });

const inMinutes = (m: number) =>
  new Date(Date.now() + m * 60_000).toISOString();

// tests/forge-health-helper.ts built this list from a `restBudget`.
const budget = () => [{ name: 'rest', ...rateLimit(5000, 10, inMinutes(30)) }];

function pr(number: number, forge: string) {
  return {
    forge,
    repo: `lab/${number}`,
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    allowedActions: [],
    status: null,
    kind: 'regular',
  };
}

async function mockDashboard(
  page: Page,
  { pullRequests = [], ...body }: Record<string, unknown>,
) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...board({
          generatedAt: new Date().toISOString(),
          forges: IDS.map((id) => unlabelled(id, { rateLimits: budget() })),
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
          pullRequests: [],
          ...body,
        }),
        // Filled here: `board` looks a row's forge up in the server's table
        // of allowed actions, which has none of these ids.
        pullRequests: (
          pullRequests as Parameters<typeof fullPullRequest>[0][]
        ).map(fullPullRequest),
      }),
    }),
  );
}

// Playwright's `toContainText` with an array: each entry in some element, in
// order. The harness only takes one.
const inOrder = async (target: Locator, wants: (string | RegExp)[]) =>
  expect
    .poll(async () => {
      const texts = await target.evaluateAll((els) =>
        els.map((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()),
      );
      let found = 0;
      for (const text of texts) {
        const want = wants[found];
        if (want === undefined) break;
        if (typeof want === 'string' ? text.includes(want) : want.test(text))
          found++;
      }
      return found;
    })
    .toBe(wants.length);

test.describe('a forge named like an inherited key (#4179)', () => {
  test('the overview badges and the budget text name the id', async ({
    page,
  }) => {
    // No mark either, so a row falls back to the word badge.
    const unmarked = (id: string) => {
      const forge = unlabelled(id, {
        rateLimits: budget(),
      });
      return {
        ...forge,
        capabilities: { ...forge.capabilities, brandMark: null },
      };
    };
    await mockDashboard(page, {
      forges: IDS.map(unmarked),
      pullRequests: IDS.map((id, i) => pr(i + 1, id)),
    });
    await page.goto('/pull-requests.html');

    const badges = page.locator('.forge-badge');
    await expect(badges).toHaveCount(2);
    await expect(badges).toHaveText(IDS_ANY_ORDER);
    for (let i = 0; i < 2; i++)
      await expect(badges.nth(i)).toHaveAttribute('class', /^forge-badge\s*$/);

    const budgets = page.locator('#forge-health .forge-health-budget');
    await expect(budgets).toHaveCount(2);
    await inOrder(budgets, [
      /^(constructor|__proto__) REST: /,
      /^(constructor|__proto__) REST: /,
    ]);
    await expect(page.locator('#forge-health')).not.toContainText(
      /function|\[object/i,
    );
  });

  test('the Branches page names the id, and an unknown reason shows the unknown wording', async ({
    page,
  }) => {
    const branch = (forge: string) => ({
      forge,
      fullName: `lab/${forge}`,
      url: `https://example.com/lab/${forge}`,
      branch: 'main',
      status: 'passed',
      commit: {
        sha: 'd98f3c2',
        subject: 'fix: change',
        author: 'sre-dev',
        committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      },
      failingJobs: [],
      finishedAt: null,
      durationSeconds: null,
      runUrl: `https://example.com/lab/${forge}/actions/runs/1`,
      checks: {
        passed: 0,
        skipped: 0,
        running: 0,
        waiting: 0,
        failed: 0,
        unknown: 0,
      },
      latestRelease: null,
      staleSince: null,
      advisories: { state: 'unknown', count: 0, reason: 'constructor' },
    });
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
    await page.route('**/api/v1/main-branches', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          mainBranchesBody({
            generatedAt: new Date().toISOString(),
            forges: IDS.map((id) => unlabelled(id)),
            counts: {
              failed: 0,
              passed: 2,
              running: 0,
              cancelled: 0,
              awaitingApproval: 0,
              none: 0,
              total: 2,
            },
            branches: IDS.map(branch),
          }),
        ),
      }),
    );
    await page.goto('/');

    const rows = page.locator('[data-testid="main-branch-row"]');
    await expect(rows).toHaveCount(2);
    // These forges carry a logo, so the row draws it and names the forge in
    // hidden text (#5893); the text tag is only for a forge with no logo.
    await expect(page.getByTestId('main-branch-forge-mark')).toHaveText(
      IDS_ANY_ORDER,
    );
    await expect(
      page.locator('[data-testid="main-branch-row"] .forge-badge'),
    ).toHaveCount(0);
    await inOrder(page.locator('.filter-pill[aria-checked]'), [
      'constructor',
      '__proto__',
    ]);
    const notices = page.getByTestId('advisories-notice');
    await expect(notices).toHaveCount(2);
    for (let i = 0; i < 2; i++)
      await expect(notices.nth(i)).not.toContainText(/function|\[object/i);
  });

  // The pages below take the forge's name from the same lookups as the
  // overview; a plain object read would show `function Object() { ... }`.
  // https://github.com/alrayyes/forge-dashboard/issues/4193
  test('Insights names the id in the rate limit list', async ({ page }) => {
    await mockDashboard(page, {});
    // The e2e server answered these; the list under test reads none of them.
    for (const path of [
      'actions-allowance',
      'issues/closed/compact',
      'pull-requests/closed/compact',
    ])
      await page.route(`**/api/v1/${path}*`, (route: Route) =>
        route.fulfill({ status: 404, json: { error: 'not found' } }),
      );
    // The page reads its tab from the address, which the harness only sets for
    // Settings.
    history.replaceState(history.state, '', '#api-limits');
    await page.goto('/insights.html#api-limits');

    const names = page.locator('#rate-limit-list .rate-limit-forge-name');
    await expect(names).toHaveText(['constructor', '__proto__']);
    await expect(page.locator('#rate-limit-list')).not.toContainText(
      /function|\[object|undefined/i,
    );
  });

  test('the pull request dialog badges the id with no colour class', async ({
    page,
  }) => {
    await mockDashboard(page, { pullRequests: [pr(1, 'constructor')] });
    await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          pullRequestDetailsBody({
            description: emptyDetails().description,
            comments: [],
            commentCount: 0,
            commentsTruncated: false,
            releaseNotes: null,
          }),
        ),
      }),
    );
    await page.goto('/pull-requests.html');
    await page
      .locator('#pr-rows .row')
      .first()
      .getByRole('button', { name: /^#\d+ / })
      .click();

    const badge = page
      .getByRole('dialog', { name: /^Pull request details/ })
      .locator('.details-ref .forge-badge');
    await expect(badge).toHaveText('constructor');
    // Svelte adds its scoped class after the forge's own.
    await expect(badge).toHaveAttribute('class', /^forge-badge\s+svelte-\w+$/);
  });

  test('the pipeline dialog names the id in its run link', async ({ page }) => {
    await serveChecks(page, () => [
      {
        name: 'job-1',
        status: 'completed',
        conclusion: 'success',
        url: 'https://example.com/lab/1/actions/runs/9/job/1',
      },
    ]);
    await mockDashboard(page, { pullRequests: [pr(1, 'constructor')] });
    await page.goto('/pull-requests.html');
    await page
      .locator('#pr-rows .row')
      .first()
      .getByRole('button', PIPELINE)
      .click();

    await expect(page.locator('#pipeline-dialog .pipeline-check')).toHaveCount(
      1,
    );
    await expect(
      page
        .locator('#pipeline-dialog')
        .getByRole('link', { name: /^Open .* on / }),
    ).toHaveText(/^Open run on constructor$/);
  });

  test('the forge health chip names the id', async ({ page }) => {
    await mockDashboard(page, {
      forges: IDS.map((id) =>
        unlabelled(id, { staleSince: new Date().toISOString() }),
      ),
    });
    await page.goto('/pull-requests.html');

    const chips = page.locator('#forge-health .forge-health-item .pulse-dot');
    await expect(chips).toHaveCount(2);
    await expect(
      page.locator('#forge-health .forge-health-item span:has(> .pulse-dot)'),
    ).toHaveText([
      /^(constructor|__proto__) reachable$/,
      /^(constructor|__proto__) reachable$/,
    ]);
  });
});
