import { createRawSnippet, mount, unmount } from 'svelte';
import { vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { detailsCache } from '#lib/data/details-cache.js';
import { fullDashboard } from '#lib/data/pull-dashboard-fixture.js';
import { body as releasesBody } from '#lib/data/releases-fixture.js';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import {
  allowedActionsFixture,
  outputFor,
} from '../../../../tests/allowed-actions-stand-in';
import capabilities from '../../../../tests/generated/forge-capabilities.json';
import { settingsSummaryBody } from '../../../../tests/settings-body-helper';
import Layout from './+layout.svelte';
import Bots from './bots/+page.svelte';
import Issues from './issues/+page.svelte';
import PullRequests from './pull-requests/+page.svelte';

// Every filter choice is drawn, and one that matches nothing is disabled unless
// it is picked, in the bar and in the phone Filters sheet (#6171). The segment
// rule is unit-tested in filters.test.ts; this is the wiring on every overview
// page that has the control.
// https://github.com/alrayyes/forge-dashboard/issues/6171
//
// Moved whole from tests/segment-single-choice.spec.ts (#5931): the pages only
// read what a stand-in server answers. The real pages are mounted inside the
// real layout.

const forgeHealth = (forge: keyof typeof capabilities.forges) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

// What the layout asks for besides the pages' own reads.
const LAYOUT_READS: Record<string, unknown> = {
  '/api/v1/auth/session': {
    kind: 'passkey',
    displayName: 'Somebody',
    username: 'somebody',
  },
  '/api/version': { version: 'dev', apiVersion: 'v1' },
  '/api/v1/settings/theme': { theme: '' },
  '/api/v1/settings/summary': settingsSummaryBody({}),
  '/api/v1/settings/timezone': { timezone: '' },
  '/api/v1/presence': { heartbeatSeconds: 60, idleAfterSeconds: 180 },
  '/api/v1/forge-notifications': { forgejo: 'off', notifications: [] },
  '/api/v1/releases': releasesBody([]),
};

const VIEWS = {
  '/pull-requests.html': PullRequests,
  '/bots.html': Bots,
  '/issues.html': Issues,
};

// What a page load does: the page inside the layout, drawn afresh. The filters
// start open, as in the e2e fixture (vitest.setup.component.ts).
async function goto(path: string) {
  await cleanup();
  resetDashboardRead();
  detailsCache.clear();
  const View = VIEWS[path as keyof typeof VIEWS];
  await render(Layout, {
    children: createRawSnippet(() => ({
      render: () => '<div></div>',
      setup: (target) => {
        const app = mount(View, { target });
        return () => {
          void unmount(app);
        };
      },
    })),
  });
  await document.fonts.ready;
}

test.beforeEach(async ({ page }) => {
  page.goto = goto;
  // The live stream never connects.
  vi.stubGlobal(
    'EventSource',
    class {
      readyState = 0;
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  for (const [path, json] of Object.entries(LAYOUT_READS))
    await page.route(`**${path}`, (route: Route) => route.fulfill({ json }));
});

type Kind = 'regular' | 'dependency';
const PAGES = [
  { name: 'Pull requests', path: '/pull-requests.html', kind: 'regular' },
  { name: 'Bots', path: '/bots.html', kind: 'dependency' },
] as const;

// With what the server adds to each pull request, from its own table, as
// tests/fixtures.ts did for the e2e spec.
function pr(
  number: number,
  kind: Kind,
  overrides: Record<string, unknown> = {},
) {
  const row = {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Change ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'sam',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind,
    closesIssues: [],
    refsIssues: [],
    shippedIn: [],
    mentionsIssues: [],
    ...overrides,
  };
  return { ...outputFor(allowedActionsFixture, row), ...row };
}

function issue(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'sam',
    authorAvatarUrl: '',
    authorUrl: '',
    housekeeping: false,
    milestone: null,
    labels: [],
    createdAt: new Date(Date.now() - number * 1000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    linkedPullRequests: [],
    referencedByPullRequests: [],
    shippedIn: [],
    mentionedByPullRequests: [],
    ...overrides,
  };
}

const refLink = {
  repo: 'acme/app',
  number: 9,
  relation: 'refs',
  tracked: true,
  state: 'open',
  url: 'https://example.com/issues/9',
  pageUrl: '/issues.html?issue=github/acme/app/9',
};
const prLink = {
  forge: 'github',
  repo: 'acme/app',
  number: 9,
  draft: false,
  pageUrl: '/pull-requests.html?pr=github/acme/app/9',
  ci: 'success',
  checks: {
    passed: 1,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
  },
  checksIncomplete: false,
  awaitingWorkflowApproval: false,
  runAwaitingApproval: 'not_waiting',
};

async function open(
  page: Page,
  path: string,
  data: { prs?: unknown[]; issues?: unknown[] },
  saved: Record<string, unknown> = {},
) {
  const prs = data.prs ?? [];
  const issues = data.issues ?? [];
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard(prs as Parameters<typeof fullDashboard>[0]),
        forges: [forgeHealth('github'), forgeHealth('forgejo')],
        issues,
        openIssueCount: issues.length,
      }),
    }),
  );
  if (Object.keys(saved).length > 0)
    await page.route('**/api/v1/settings/filter-state', (route: Route) =>
      route.request().method() !== 'GET'
        ? route.fallback()
        : route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              shared: {},
              pr: {},
              issue: {},
              view: {},
              ...saved,
            }),
          }),
    );
  await page.goto(path);
  await expect(page.locator('.row').first()).toBeVisible();
}

const openSheet = async (page: Page) => {
  await page.getByRole('button', { name: /^Filters/ }).click();
  return page.locator('dialog#filter-sheet');
};
const axe = (page: Page) =>
  new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();

for (const { name, path, kind } of PAGES) {
  test.describe(`${name}: a choice that matches nothing`, () => {
    test('Refs Yes is disabled in the bar when no pull request references an issue', async ({
      page,
    }) => {
      await open(page, path, { prs: [pr(1, kind), pr(2, kind)] });
      const group = page.locator('.filter-bar > .refs-group');
      await expect(group.locator('[data-ref="yes"]')).toHaveAttribute(
        'data-no-match',
        'true',
      );
      await expect(group.locator('[data-ref="no"]')).toBeEnabled();
      expect((await axe(page)).violations).toEqual([]);
    });

    test('Refs Yes is disabled in the phone Filters sheet, with no axe violations', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await open(page, path, { prs: [pr(1, kind), pr(2, kind)] });
      const sheet = await openSheet(page);
      await expect(
        sheet.locator('.refs-group [data-ref="yes"]'),
      ).toHaveAttribute('data-no-match', 'true');
      expect((await axe(page)).violations).toEqual([]);
    });

    test('Refs issue enables both choices when both are backed', async ({
      page,
    }) => {
      await open(page, path, {
        prs: [pr(1, kind, { refsIssues: [refLink] }), pr(2, kind)],
      });
      const group = page.locator('.filter-bar > .refs-group');
      await expect(group.locator('[data-ref="any"]')).toBeEnabled();
      await expect(group.locator('[data-ref="yes"]')).toBeEnabled();
      await expect(group.locator('[data-ref="no"]')).toBeEnabled();
      expect((await axe(page)).violations).toEqual([]);
    });

    test('a picked Refs choice stays enabled', async ({ page }) => {
      await open(
        page,
        path,
        { prs: [pr(1, kind), pr(2, kind)] },
        { pr: { refs: 'no' } },
      );
      const group = page.locator('.filter-bar > .refs-group');
      await expect(group.locator('[data-ref="no"]')).toBeEnabled();
      await expect(group.locator('[data-ref="no"]')).toHaveAttribute(
        'aria-checked',
        'true',
      );
      await expect(group.locator('[data-ref="any"]')).toBeVisible();
    });

    for (const [label, flag] of [
      ['only On', true],
      ['only Off', false],
    ] as const) {
      test(`Auto-merge disables the other choice when ${label} is backed`, async ({
        page,
      }) => {
        await page.setViewportSize({ width: 390, height: 800 });
        await open(page, path, {
          prs: [
            pr(1, kind, { autoMergeEnabled: flag }),
            pr(2, kind, { autoMergeEnabled: flag }),
          ],
        });
        const sheet = await openSheet(page);
        const empty = flag ? 'off' : 'on';
        await expect(
          sheet.locator(`.am-group [data-am="${empty}"]`),
        ).toHaveAttribute('data-no-match', 'true');
        await expect(
          page.locator(`.filter-bar > .am-group [data-am="${empty}"]`),
        ).toHaveAttribute('data-no-match', 'true');
        expect((await axe(page)).violations).toEqual([]);
      });
    }

    test('Auto-merge enables On and Off when both are backed, and keeps a pick', async ({
      page,
    }) => {
      await open(page, path, {
        prs: [
          pr(1, kind, { autoMergeEnabled: true }),
          pr(2, kind, { autoMergeEnabled: false }),
        ],
      });
      const group = page.locator('.filter-bar > .am-group');
      await expect(group.locator('[data-am="on"]')).toBeEnabled();
      await expect(group.locator('[data-am="off"]')).toBeEnabled();

      await open(
        page,
        path,
        {
          prs: [
            pr(1, kind, { autoMergeEnabled: true }),
            pr(2, kind, { autoMergeEnabled: true }),
          ],
        },
        { pr: { autoMerge: 'on' } },
      );
      await expect(group.locator('[data-am="on"]')).toBeEnabled();
      await expect(group.locator('[data-am="on"]')).toHaveAttribute(
        'aria-checked',
        'true',
      );
    });

    test('the Forgejo pill is disabled when every row is on GitHub, in the bar and the sheet', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await open(page, path, { prs: [pr(1, kind), pr(2, kind)] });
      const sheet = await openSheet(page);
      await expect(sheet.locator('[data-pill="github"]')).toBeEnabled();
      await expect(sheet.locator('[data-pill="forgejo"]')).toBeDisabled();
      await expect(
        page.locator('.filter-bar .quick-pills [data-pill="forgejo"]'),
      ).toBeDisabled();
      expect((await axe(page)).violations).toEqual([]);
    });

    test('both forge pills are enabled when the rows span both forges', async ({
      page,
    }) => {
      await open(page, path, {
        prs: [pr(1, kind), pr(2, kind, { forge: 'forgejo' })],
      });
      const bar = page.locator('.quick-pills[data-group="forge"]');
      await expect(bar.locator('[data-pill="github"]')).toBeEnabled();
      await expect(bar.locator('[data-pill="forgejo"]')).toBeEnabled();
      expect((await axe(page)).violations).toEqual([]);
    });

    test('Running CI is disabled when nothing runs, and enabled when something does', async ({
      page,
    }) => {
      await open(page, path, { prs: [pr(1, kind), pr(2, kind)] });
      const running = page.locator(
        '.filter-bar .quick-pills [data-pill="running"]',
      );
      await expect(running).toHaveAttribute('data-no-match', 'true');
      expect((await axe(page)).violations).toEqual([]);

      await open(page, path, {
        prs: [pr(1, kind, { ci: 'pending' }), pr(2, kind)],
      });
      await expect(running).toBeEnabled();
    });

    test('an active Running CI pill stays enabled when every row is running', async ({
      page,
    }) => {
      await open(
        page,
        path,
        {
          prs: [pr(1, kind, { ci: 'pending' }), pr(2, kind, { ci: 'pending' })],
        },
        { pr: { ci: 'running' } },
      );
      const running = page.locator(
        '.filter-bar .quick-pills [data-pill="running"]',
      );
      await expect(running).toBeEnabled();
      await expect(running).toHaveAttribute('aria-checked', 'true');
    });
  });
}

test.describe('Issues: a choice that matches nothing', () => {
  test('the referencing pull request control disables Yes when no issue has one', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await open(page, '/issues.html', { issues: [issue(1), issue(2)] });
    const sheet = await openSheet(page);
    await expect(sheet.locator('.refs-group [data-ref="yes"]')).toHaveAttribute(
      'data-no-match',
      'true',
    );
    expect((await axe(page)).violations).toEqual([]);
  });

  test('the control enables both choices when both are backed', async ({
    page,
  }) => {
    await open(page, '/issues.html', {
      issues: [issue(1, { referencedByPullRequests: [prLink] }), issue(2)],
    });
    const group = page.locator('.filter-bar > .refs-group');
    await expect(group.locator('[data-ref="yes"]')).toBeEnabled();
    await expect(group.locator('[data-ref="no"]')).toBeEnabled();
    expect((await axe(page)).violations).toEqual([]);
  });

  test('a picked choice stays enabled', async ({ page }) => {
    await open(
      page,
      '/issues.html',
      { issues: [issue(1), issue(2)] },
      { issue: { refBy: 'no' } },
    );
    await expect(
      page.locator('.filter-bar > .refs-group [data-ref="no"]'),
    ).toBeEnabled();
    await expect(
      page.locator('.filter-bar > .refs-group [data-ref="no"]'),
    ).toHaveAttribute('aria-checked', 'true');
  });

  test('the Forgejo pill is disabled when every issue is on GitHub', async ({
    page,
  }) => {
    await open(page, '/issues.html', { issues: [issue(1), issue(2)] });
    await expect(
      page.locator('.filter-bar .quick-pills [data-pill="forgejo"]'),
    ).toBeDisabled();
    expect((await axe(page)).violations).toEqual([]);
  });
});

// Narrowing the list dims the choice that holds focus. A dimmed choice is still
// a control that takes focus, so focus stays where the reader put it (#7363).
test('a choice dimmed under focus keeps focus', async ({ page }) => {
  await open(page, '/pull-requests.html', {
    prs: [
      pr(1, 'regular', { ci: 'failure' }),
      pr(2, 'regular', { mergeStatus: 'conflicting' }),
    ],
  });
  const bar = (group: string, pill: string) =>
    page.locator(
      `.filter-bar .quick-pills[data-group="${group}"] [data-pill="${pill}"]`,
    );
  // The page may still be settling after load and take focus back, so retry.
  await expect(async () => {
    await bar('ci', 'failing').focus();
    await expect(bar('ci', 'failing')).toBeFocused({ timeout: 500 });
  }).toPass();
  // A script click, so the pressed pill doesn't take focus first.
  await bar('merge', 'conflicting').evaluate((el) =>
    (el as HTMLElement).click(),
  );
  await expect(bar('ci', 'failing')).toHaveAttribute('data-no-match', 'true');
  await expect(bar('ci', 'failing')).toBeFocused();
});

test('on a phone, the quick pills stay in the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, '/pull-requests.html', {
    prs: [pr(1, 'regular'), pr(2, 'regular', { forge: 'forgejo' })],
  });
  await expect(page.locator('.filter-bar .quick-pills').first()).toBeHidden();
  expect((await axe(page)).violations).toEqual([]);
});
