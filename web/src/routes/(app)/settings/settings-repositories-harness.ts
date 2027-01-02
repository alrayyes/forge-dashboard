// What the component tests of Settings, Repositories share: the answers the
// page's other cards ask for, and a way to open the group over whatever the
// test routed as the dashboard.
import { afterEach, beforeEach, vi } from 'vitest';

export { dashboardBody, forgeHealth } from '../../../lib/data/dashboard-mock';

import { settleDashboardRead } from '../../../lib/data/dashboard-read.svelte.js';
import {
  page,
  type Route,
} from '../../../lib/page/pipeline-run-output-harness';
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
