import { expect, type Locator, type Page, type Route } from '@playwright/test';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import {
  closedMilestoneIssue,
  fullMilestoneIssue,
  fullMilestoneIssues,
} from './milestone-issues-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Every link in the milestone dialog, the advisories dialog and the audit log
// is plain-clicked where it is drawn: one to a tracked issue or pull request
// opens here, one that goes elsewhere is left to the browser, and so is any
// link with a modifier held. The row pages hold no such links of their own, so
// each step opens the dialog first. It is an e2e test because the rule is a
// document-level click handler that only the real page and dialog together
// run; a component test of one dialog would not see the page's half.
// https://github.com/alrayyes/forge-dashboard/issues/7205

const REPO = 'alrayyes/forge-dashboard';
const URL_OF = `https://github.com/${REPO}`;
const now = new Date().toISOString();

const HERE = 'here';
const BROWSER = 'browser';
type Where = typeof HERE | typeof BROWSER;

const details = {
  description: {
    text: 'Text.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: {
      thumbsUp: { count: 0, logins: [] },
      thumbsDown: { count: 0, logins: [] },
    },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  releaseNotes: null,
};

const trackedRepo = {
  forge: 'github',
  fullName: REPO,
  url: URL_OF,
  logoUrl: `${URL_OF}.png`,
  hasWebhook: true,
  canManageWebhooks: false,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
};

const issueOf = (number: number) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Issue ${number}`,
  url: `${URL_OF}/issues/${number}`,
  author: 'claude',
  labels: [],
  milestone: {
    number: 1,
    title: 'v2.0',
    state: 'open',
    dueOn: null,
    openCount: 0,
    closedCount: 2,
    complete: true,
    url: `${URL_OF}/milestone/1`,
  },
  createdAt: now,
  updatedAt: now,
});

// The forge is not reachable from a test: a followed link only has to open.
async function stubForge(page: Page) {
  for (const host of ['github.com', 'example.org', 'nvd.nist.gov']) {
    await page
      .context()
      .route(`https://${host}/**`, (route: Route) =>
        route.fulfill({ status: 200, contentType: 'text/html', body: 'forge' }),
      );
  }
}

async function serveBoard(page: Page, issues: object[] = []) {
  await stubForge(page);
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      json: { ...fullDashboard([], issues), repos: [trackedRepo] },
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({ json: pullRequestDetailsBody(details) }),
  );
  await page.route('**/api/v1/issues/details*', (route: Route) =>
    route.fulfill({ json: issueDetailsBody(details) }),
  );
}

const watchClick = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { stayed: boolean; taken?: boolean };
    w.stayed = true;
    w.taken = undefined;
    document.addEventListener(
      'click',
      (event) => {
        w.taken = event.defaultPrevented;
      },
      { once: true },
    );
  });
const readClick = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { stayed?: boolean; taken?: boolean };
    return { stayed: w.stayed === true, prevented: w.taken === true };
  });

// Plain-clicks the link `index` of `links`, with the dialog open, and says
// what the click did. A link that leaves is waited for as the popup it opens;
// one handled here, as the item dialog showing, and only then is it checked
// that no tab came.
async function click(
  page: Page,
  links: Locator,
  index: number,
  where: Where,
  href: string,
) {
  const link = links.nth(index);
  await watchClick(page);
  const seen: Page[] = [];
  const onPage = (tab: Page) => seen.push(tab);
  page.context().on('page', onPage);
  try {
    if (where === BROWSER) {
      const popup = page.context().waitForEvent('page');
      await link.click();
      await (await popup).close();
    } else {
      await link.click();
      await expect(itemDialog(page), `${href} did not open here`).toBeVisible();
    }
  } finally {
    page.context().off('page', onPage);
  }
  const state = await readClick(page);
  const tabs = where === BROWSER ? 1 : seen.length;
  for (const tab of seen) if (!tab.isClosed()) await tab.close();
  return { ...state, tabs };
}

// A Ctrl-click is the browser's own: it opens a tab and nothing takes it.
async function modifiedClickIsLeftAlone(
  page: Page,
  links: Locator,
  index: number,
) {
  await watchClick(page);
  const popup = page.context().waitForEvent('page');
  await links.nth(index).click({ modifiers: ['ControlOrMeta'] });
  await (await popup).close();
  return !(await readClick(page)).prevented;
}

const itemDialog = (page: Page) =>
  page.getByRole('dialog', { name: /(Issue|Pull request) details/ });

// Walks every link `scope` holds, `open` putting the dialog back each time.
// `expected` is every address the dialog may hold and where a plain click on
// it goes, so a link added later without a decision fails here.
async function everyLink(
  page: Page,
  scope: () => Locator,
  open: () => Promise<void>,
  expected: Record<string, Where>,
  path: string,
) {
  await open();
  const hrefs = await scope().evaluateAll((els) =>
    els.map((el) => (el as HTMLAnchorElement).href),
  );
  const byText = (a: string, b: string) => a.localeCompare(b);
  expect([...new Set(hrefs)].sort(byText)).toEqual(
    Object.keys(expected).sort(byText),
  );

  for (let i = 0; i < hrefs.length; i++) {
    const href = hrefs[i];
    if (i > 0) await open();
    expect(
      await modifiedClickIsLeftAlone(page, scope(), i),
      `${href} with a modifier was taken`,
    ).toBe(true);

    await open();
    const result = await click(page, scope(), i, expected[href], href);
    expect(new URL(page.url()).pathname, `${href} left the page`).toBe(path);
    expect(result.stayed, `${href} reloaded the page`).toBe(true);
    if (expected[href] === HERE) {
      expect(result.prevented, `${href} was left to the browser`).toBe(true);
      expect(result.tabs, `${href} opened a tab`).toBe(0);
    } else {
      expect(result.prevented, `${href} was taken, it leaves`).toBe(false);
      expect(result.tabs, `${href} did not open on its own`).toBe(1);
    }
  }
}

test('every link in the milestone dialog is handled as it should (#7205)', async ({
  page,
}) => {
  await serveBoard(page, [issueOf(1)]);
  await page.route('**/api/v1/milestones/**', (route: Route) =>
    route.fulfill({
      json: fullMilestoneIssues({
        repo: REPO,
        milestone: {
          number: 1,
          title: 'v2.0',
          state: 'open',
          dueOn: null,
          url: `${URL_OF}/milestone/1`,
        },
        openCount: 1,
        closedCount: 2,
        complete: true,
        items: route.request().url().includes('state=closed')
          ? [
              closedMilestoneIssue({
                number: 3,
                title: 'Login loops',
                closedBy: {
                  repo: REPO,
                  number: 30,
                  url: `${URL_OF}/pull/30`,
                },
              }),
              closedMilestoneIssue({
                number: 4,
                title: 'Export is slow',
                closedBy: {
                  repo: REPO,
                  number: 31,
                  url: `${URL_OF}/pull/31`,
                },
              }),
            ]
          : [fullMilestoneIssue({ number: 5, title: 'Still open' })],
        pullRequests: {},
        moreUrl: `${URL_OF}/milestone/1`,
      }),
    }),
  );
  await page.goto('/issues.html');

  const dialog = page.getByRole('dialog', { name: /v2\.0/ });
  const open = async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: /^Milestone: v2\.0/ }).click();
    await expect(dialog).toContainText('Closed');
    await dialog
      .getByRole('button', { name: /closed/i })
      .first()
      .click();
    await expect(dialog.getByRole('link', { name: /Closed by/ })).toHaveCount(
      2,
    );
  };

  await everyLink(
    page,
    () => dialog.locator('a[href]'),
    open,
    {
      // The repository and the milestone's own page: not an item.
      [`${URL_OF}/milestone/1`]: BROWSER,
      [`${URL_OF}/pull/30`]: HERE,
      [`${URL_OF}/pull/31`]: HERE,
    },
    '/issues.html',
  );
});

const advisory = (over: object = {}) => ({
  number: 1,
  state: 'open',
  severity: 'high',
  summary: 'Flaw in a dependency',
  ghsaId: 'GHSA-aaaa-bbbb-1',
  cveId: 'CVE-2026-0001',
  package: 'pkg',
  ecosystem: 'npm',
  scope: 'runtime',
  relationship: 'direct',
  manifestPath: 'package.json',
  openedAt: now,
  vulnerableVersions: '< 2.0.0',
  patchedVersion: '2.0.0',
  cvss: { score: 7.5, vector: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:N/A:N' },
  weaknesses: [{ id: 'CWE-79', name: 'Cross-site Scripting' }],
  description: `Fixed in [the issue](${URL_OF}/issues/12), see [elsewhere](https://example.org/x).`,
  references: [`${URL_OF}/pull/42`, 'https://nvd.nist.gov/vuln/detail/CVE-1'],
  url: `${URL_OF}/security/dependabot/1`,
  ...over,
});

test('every link in the advisories dialog is handled as it should (#7205)', async ({
  page,
}) => {
  await serveBoard(page, []);
  await page.route('**/api/v1/main-branches/advisories*', (route: Route) =>
    route.fulfill({
      json: {
        state: 'known',
        url: `${URL_OF}/security/dependabot`,
        advisories: [advisory()],
      },
    }),
  );
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      json: mainBranchesBody({
        forges: [forgeHealth('github')],
        generatedAt: now,
        counts: {
          failed: 0,
          passed: 1,
          running: 0,
          cancelled: 0,
          awaitingApproval: 0,
          none: 0,
          total: 1,
        },
        branches: [
          {
            forge: 'github',
            fullName: REPO,
            url: URL_OF,
            branch: 'main',
            status: 'passed',
            commit: {
              sha: 'd98f3c2',
              subject: 'fix: a change',
              author: 'claude',
              committedAt: now,
            },
            failingJobs: [],
            finishedAt: now,
            durationSeconds: 60,
            runUrl: `${URL_OF}/actions/runs/1`,
            staleSince: null,
            checks: {
              passed: 1,
              running: 0,
              waiting: 0,
              failed: 0,
              skipped: 0,
              unknown: 0,
            },
            latestRelease: null,
            advisories: {
              state: 'known',
              count: 1,
              highest: 'high',
              url: `${URL_OF}/security/dependabot`,
            },
          },
        ],
      }),
    }),
  );
  await page.goto('/');

  const dialog = page.getByTestId('advisories-dialog');
  const open = async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByTestId('main-branch-advisories').click();
    await expect(dialog).toBeVisible();
    await page.getByTestId('advisory-row').click();
    // The description is rendered after the detail is drawn, the first time
    // over a lazy markdown chunk, so wait for a link of it before reading any.
    await expect(dialog.getByRole('link', { name: 'elsewhere' })).toBeVisible();
  };

  await everyLink(
    page,
    () => dialog.locator('a[href]'),
    open,
    {
      [`${URL_OF}/security/dependabot/1`]: BROWSER,
      [`${URL_OF}/issues/12`]: HERE,
      'https://example.org/x': BROWSER,
      [`${URL_OF}/pull/42`]: HERE,
      'https://nvd.nist.gov/vuln/detail/CVE-1': BROWSER,
    },
    '/',
  );
});

const forgeCall = (id: number) => ({
  id,
  at: new Date(Date.now() - id * 60_000).toISOString(),
  type: 'forge_call',
  severity: 'info',
  subject: 'merge',
  code: 'done',
  attrs: { forge: 'github', repo: REPO, number: String(id), initiator: 'user' },
});

test('every link in the audit log is handled as it should (#7205)', async ({
  page,
}) => {
  await serveBoard(page);
  await page.route('**/api/v1/server-events*', (route: Route) =>
    route.fulfill({
      json: { events: [forgeCall(1), forgeCall(2)], cut: false },
    }),
  );
  await page.goto('/audit-log.html');
  await expect(page.getByRole('table')).toBeVisible();

  const open = async () => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // The targets are text until the tracked repositories have been read. The
    // arrow at the end of a row opens the event now, so only the target links
    // are left: one a row.
    await expect(
      page.getByRole('table').locator('a[href]:visible'),
    ).toHaveCount(2);
  };
  await everyLink(
    page,
    () => page.getByRole('table').locator('a[href]:visible'),
    open,
    {
      [`${URL_OF}/issues/1`]: HERE,
      [`${URL_OF}/issues/2`]: HERE,
    },
    '/audit-log.html',
  );
});
