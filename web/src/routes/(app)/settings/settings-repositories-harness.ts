// What the component tests of Settings, Repositories share: the answers the
// page's other cards ask for, and a way to open the group over whatever the
// test routed as the dashboard.
import { afterEach, beforeEach, vi } from 'vitest';
import { dashboardBody as partialDashboard } from '../../../../../tests/dashboard-body-helper';
import table from '../../../../../tests/generated/forge-capabilities.json';
import { settleDashboardRead } from '../../../lib/dashboard-read.svelte.js';
import {
  page,
  type Route,
} from '../../../lib/page/pipeline-run-output-harness';
import { fullDashboard } from '../../../lib/pull-dashboard-fixture';
import FIXTURE from '../../../lib/settings-page.fixture.json';
import { setTimezoneSetting } from '../../../lib/time.svelte.js';

beforeEach(async () => {
  setTimezoneSetting('');
  // The schema requires a clientId on the OAuth connection, which the fixture
  // leaves out.
  const setup = Object.fromEntries(
    Object.entries(FIXTURE.answers['/api/v1/setup']).map(([name, part]) => [
      name,
      typeof part === 'object' && 'redirectUri' in part
        ? { clientId: '', ...part }
        : part,
    ]),
  );
  const answers: Record<string, unknown> = {
    ...FIXTURE.answers,
    '/api/v1/setup': setup,
    '/api/v1/tokens': [],
  };
  await page.route('**/api/v1/settings/theme', (route: Route) =>
    route.fulfill({ json: {} }),
  );
  await page.route(
    (url) => url.pathname in answers,
    (route: Route) =>
      route.fulfill({
        json: answers[new URL(route.request().url()).pathname],
      }),
  );
});

// One forge's entry, as tests/forge-health-helper.ts builds it. That helper
// imports Playwright, which a component test can't load.
export const forgeHealth = (
  forge: keyof typeof table.forges,
  over: Record<string, unknown> = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

// A whole dashboard body around what a test is about: api/openapi.yaml requires
// fields that none of these tests reads.
export const dashboardBody = (
  over: Record<string, unknown> & Parameters<typeof partialDashboard>[0],
) => {
  const body = { ...fullDashboard([]), ...partialDashboard(over) };
  const repos = body.repos as { fullName: string }[];
  return {
    ...body,
    repos: repos.map((repo) => ({
      url: `https://example.test/${repo.fullName}`,
      // Left out, the page reads it as no, which is what these tests meant.
      canManageWebhooks: false,
      ...repo,
    })),
  };
};

// A test may stand in for window.confirm.
afterEach(() => {
  vi.restoreAllMocks();
});

// The app's layout reads the dashboard and the page follows that read. A second
// call is a reload: the page is mounted afresh over what the server says now.
export async function openRepositories() {
  await page.goto('/settings.html#repositories');
  const res = await fetch('/api/v1/dashboard');
  settleDashboardRead(await res.json());
}
