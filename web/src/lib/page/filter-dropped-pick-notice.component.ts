import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/filter-dropped-pick-notice.spec.ts (#5931): the real page is mounted over
// a stand-in server.

const table = generated as { forges: Record<string, object> };
const forgeHealth = (
  forge: 'github' | 'forgejo',
  over: Record<string, unknown> = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

// The stream never connects, as the spec's aborted request never did.
class DeadSource extends EventTarget {
  readyState = 2;
  onerror: ((e: Event) => void) | null = null;
  constructor() {
    super();
    queueMicrotask(() => {
      const failed = new Event('error');
      this.onerror?.(failed);
      this.dispatchEvent(failed);
    });
  }
  close() {}
}

// As tests/server-fixture.ts does (a reader who left the filters open).
async function visit(page: Page, path: string) {
  window.EventSource = DeadSource as unknown as typeof EventSource;
  localStorage.setItem('forge-board-filters-open', 'yes');
  document.documentElement.setAttribute('data-filters-open', '');
  await page.goto(path);
}

// A pick saved by an earlier build that no longer fits the limits is cut as
// the page loads. The page now says what was dropped, once.
// https://github.com/alrayyes/forge-dashboard/issues/2558

async function open(page: Page, labels: string[]) {
  const value = JSON.stringify({
    shared: { label: labels.join('\n') },
    rev: 1,
  });
  // biome-ignore lint/suspicious/noDocumentCookie: the pick an earlier build saved
  document.cookie = `forge-board-filters=${encodeURIComponent(value)}; path=/`;
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          ...fullDashboard([]),
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [],
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await visit(page, '/issues.html');
}

const toasts = (page: Page) => page.locator('#feedback-toasts');

test('names the labels a saved pick lost', async ({ page }) => {
  await open(
    page,
    Array.from({ length: 22 }, (_, i) => `label-${i}`),
  );
  await expect(toasts(page)).toContainText('label-20, label-21');
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});

test('says nothing when the saved pick fits', async ({ page }) => {
  await open(page, ['bug', 'docs']);
  // The snapshot has no issues: the empty state says it is drawn.
  await expect(page.locator('#issue-empty')).toBeVisible();
  await expect(toasts(page)).not.toContainText('dropped');
});
