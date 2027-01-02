import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import {
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/unreachable-fresh-read.spec.ts (#5931): the real page is mounted over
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

// #6823: a forge whose freshest read is just before its snapshot is not called
// unreachable by the live region. Why a browser: the live region reads what the
// page builds from the raw snapshot, and no lower layer covers that wiring (the
// unit tests feed each already marked). The incident's shape: a failed full refresh
// kinded unreachable, the complete read equal to the freshest, 20s old.

async function open(page: Page, freshestReadAt: boolean) {
  const generatedAt = new Date();
  const read = new Date(generatedAt.getTime() - 20_000).toISOString();
  const github = forgeHealth('github', {
    reachable: false,
    errorKind: 'unreachable',
    staleSince: read,
    ...(freshestReadAt ? { freshestReadAt: read } : {}),
  });
  const forges = [github, forgeHealth('forgejo')];
  const { navCounts, countsByKind, ...rest } = fullDashboard([]);
  const branches = {
    generatedAt: generatedAt.toISOString(),
    forges,
    branches: [],
  };
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      json: dashboardBody({
        ...rest,
        generatedAt: generatedAt.toISOString(),
        readIntervalSeconds: 600,
        forges,
        navCounts,
        countsByKind,
        mainBranches: branches,
        hiddenDraftsByPage: { pullRequests: 0, releases: 0, bots: 0 },
        hiddenDraftsByKind: { regular: 0, dependency: 0, release: 0 },
        autoMerged: [],
        queuedActions: [],
        recentlyStarted: false,
        hideDependencyDashboard: false,
        ignoredTitlesSet: false,
        pullRequests: [],
        issues: [],
        openIssueCount: 0,
        repos: [],
        hiddenDrafts: 0,
        firstRefreshDone: true,
      }),
    }),
  );
  await visit(page, '/pull-requests.html');
}

test.describe('a read just before the snapshot (#6823)', () => {
  test('the live region says the full refresh failed', async ({ page }) => {
    await open(page, true);

    await expect(page.locator('#forge-health-live')).toContainText(
      'GitHub full refresh failed',
    );
    await expect(page.locator('#forge-health-live')).not.toContainText(
      'unreachable',
    );
  });

  test('with no read since, the live region still says unreachable', async ({
    page,
  }) => {
    await open(page, false);

    await expect(page.locator('#forge-health-live')).toContainText(
      'GitHub unreachable',
    );
  });
});
