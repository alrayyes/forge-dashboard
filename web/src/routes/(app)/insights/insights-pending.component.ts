// Insights drew its empty-data text ("No open issues.") while the first
// dashboard read was still pending. It now draws the Issues skeleton, aria-busy
// and a polite status, and the empty text only after a read that answered with
// zero records. https://github.com/alrayyes/forge-dashboard/issues/3367
// Moved from tests/insights-webhooks-pending.spec.ts (#5931).
import { render } from 'vitest-browser-svelte';
import { compactBody } from '#lib/data/closed-compact-fixture.js';
import {
  settleDashboardRead,
  settleFailedRead,
} from '#lib/data/dashboard-read.svelte.js';
import {
  firstRefresh,
  setFirstRefresh,
  settleFirstRefresh,
  startFirstRefreshWait,
} from '#lib/data/first-refresh.svelte.js';
import { fullDashboard } from '#lib/data/pull-dashboard-fixture.js';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import { dashboardBody } from '../../../../../tests/dashboard-body-helper';
import table from '../../../../../tests/generated/forge-capabilities.json';
import Insights from './+page.svelte';
import '../../../style.css';

// One forge's entry, as tests/forge-health-helper.ts builds it. That helper
// imports Playwright, which a component test can't load.
const forgeHealth = (
  forge: keyof typeof table.forges,
  over: Record<string, unknown> = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

// api/openapi.yaml requires fields that none of these tests reads.
const body = (over: Record<string, unknown>) => ({
  ...fullDashboard([]),
  ...dashboardBody(over),
});

// The app's layout makes the dashboard read and the page only follows it. The
// read stays pending until the test releases it.
async function open(page: Page) {
  // Nothing has closed, as on a server with no history.
  await page.route(
    (url) => url.pathname.endsWith('/closed/compact'),
    (route: Route) =>
      route.fulfill({ json: compactBody(route.request().url(), []) }),
  );
  Object.assign(firstRefresh, {
    done: undefined,
    settled: false,
    waited: false,
    startedAt: undefined,
  });
  startFirstRefreshWait();
  await render(Insights, {
    target: document.body.appendChild(document.createElement('main')),
  });
  void fetch('/api/v1/dashboard').then(async (res) => {
    if (!res.ok) {
      settleFailedRead(res);
      settleFirstRefresh();
      return;
    }
    const data = await res.json();
    settleDashboardRead(data);
    setFirstRefresh(data.firstRefreshDone);
  });
}

const isRead = (url: string) => new URL(url).pathname === '/api/v1/dashboard';

const EMPTY = body({
  readIntervalSeconds: 600,
  firstRefreshDone: true,
  forges: [forgeHealth('github', { repoCount: 0 })],
  repos: [],
  pullRequests: [],
  issues: [],
});

const repo = (name: string, hasWebhook: boolean) => ({
  forge: 'github',
  fullName: `acme/${name}`,
  url: `https://example.test/acme/${name}`,
  hasWebhook,
  canManageWebhooks: false,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
});

const FULL = {
  ...EMPTY,
  forges: [forgeHealth('github', { repoCount: 2 })],
  repos: [repo('web', true), repo('api', false)],
};

type Answer = { status: number; body: unknown };

// Holds the first read until `release` is called, then answers with `answer`.
async function holdRead(page: Page, answer: Answer) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/dashboard*', async (route: Route) => {
    if (!isRead(route.request().url())) return route.fallback();
    await gate;
    return route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: JSON.stringify(answer.body),
    });
  });
  return release;
}

const PAGES = [
  {
    name: 'Insights',
    line: 'Loading your insights…',
    emptyTexts: ['No open issues.'],
    // The chart cards' own text on a failed read is #3361.
    failedHides: ['No open issues.'],
    zeroText: 'No open issues.',
    real: { selector: '#issue-age-empty', text: 'No open issues.' },
    // The Issues tab (#8502): Backlog, Time to close, Issue age and Busiest
    // repos.
    skeletons: 4,
    busyRegions: 4,
  },
];

const busy = (page: Page) => page.locator('[aria-busy="true"]');

for (const p of PAGES) {
  test.describe(`${p.name} while the first read is pending`, () => {
    test('shows skeletons, aria-busy, a status and a neutral label, then the real content', async ({
      page,
    }) => {
      const release = await holdRead(page, { status: 200, body: FULL });
      await open(page);

      await expect(page.getByTestId('list-skeleton')).toHaveCount(p.skeletons);
      await expect(busy(page)).toHaveCount(p.busyRegions);
      await expect(page.getByTestId('first-refresh-status')).toHaveText(p.line);
      await expect(page.getByTestId('first-refresh-status')).toHaveAttribute(
        'aria-live',
        'polite',
      );
      // One live region, outside every busy region, and not drawn: the
      // neutral label and the skeleton are the only visible loading text.
      const live = page.locator('[aria-live="polite"]', {
        hasText: p.line,
      });
      await expect(live).toHaveCount(1);
      expect(
        await live.evaluate((el) => el.closest('[aria-busy="true"]') === null),
      ).toBe(true);
      const box = await live.boundingBox();
      expect(box?.width).toBeLessThanOrEqual(1);
      expect(box?.height).toBeLessThanOrEqual(1);
      for (const text of p.emptyTexts) {
        await expect(page.locator('body')).not.toContainText(text);
      }
      await expect(page.getByRole('alert')).toHaveCount(0);

      release();
      await expect(page.locator(p.real.selector)).toContainText(p.real.text);
      await expect(page.getByTestId('list-skeleton')).toHaveCount(0);
      await expect(busy(page)).toHaveCount(0);
      await expect(page.getByTestId('first-refresh-status')).toHaveText('');
    });

    test('an answer that says the first refresh is not done is still pending', async ({
      page,
    }) => {
      const release = await holdRead(page, {
        status: 200,
        body: { ...EMPTY, firstRefreshDone: false },
      });
      await open(page);
      release();

      await expect(page.getByTestId('list-skeleton')).toHaveCount(p.skeletons);
      await expect(busy(page)).toHaveCount(p.busyRegions);
      for (const text of p.emptyTexts) {
        await expect(page.locator('body')).not.toContainText(text);
      }
    });

    test('a read that answers with zero records shows the real empty text', async ({
      page,
    }) => {
      const release = await holdRead(page, { status: 200, body: EMPTY });
      await open(page);
      release();

      await expect(page.locator('body')).toContainText(p.zeroText);
      await expect(page.getByTestId('list-skeleton')).toHaveCount(0);
      await expect(busy(page)).toHaveCount(0);
    });

    test('a failed read shows the alert, not the skeleton and not the empty text', async ({
      page,
    }) => {
      const release = await holdRead(page, {
        status: 500,
        body: { error: 'boom' },
      });
      await open(page);
      await expect(page.getByTestId('list-skeleton')).toHaveCount(p.skeletons);
      release();

      await expect(page.getByRole('alert')).toContainText(
        'The backend answered with an error (500)',
      );
      await expect(page.getByTestId('list-skeleton')).toHaveCount(0);
      await expect(busy(page)).toHaveCount(0);
      for (const text of p.failedHides) {
        await expect(page.locator('body')).not.toContainText(text);
      }
    });

    test('the skeleton does not animate under reduced motion', async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await holdRead(page, { status: 200, body: FULL });
      await open(page);
      const bar = page.locator('.skeleton-bar').first();
      await expect(bar).toBeVisible();
      await expect(bar).toHaveCSS('animation-name', 'none');

      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await expect(bar).toHaveCSS('animation-name', 'skeleton-shimmer');
    });

    test(`the pending state has no axe violations (light and dark)`, async ({
      page,
    }) => {
      for (const scheme of ['light', 'dark'] as const) {
        await test.step(`${scheme}`, async () => {
          await page.emulateMedia({ colorScheme: scheme });

          await holdRead(page, { status: 200, body: FULL });

          await open(page);

          await expect(page.getByTestId('list-skeleton').first()).toBeVisible();

          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();

          expect(results.violations).toEqual([]);
        });
      }
    });
  });
}
