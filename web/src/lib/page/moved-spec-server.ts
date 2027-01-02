import {
  allowedActionsFixture,
  outputFor,
  type StandInPR,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { fullPullRequest } from '../../../../tests/full-rows-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import type { Page } from './pipeline-run-output-harness';

// What specs moved out of tests/ (#5931) had from the e2e fixtures, which a
// component test can't import because they reach Playwright.

const table = generated as { forges: Record<string, object> };

export const forgeHealth = (
  forge: string,
  over: Record<string, unknown> = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

// The server's side of a row, as tests/allowed-actions-stand-in.ts filled it
// into a spec's mocked snapshot: what the row states wins, bar outOfDate.
function answered<T extends object>(row: T) {
  const stated = row as unknown as StandInPR;
  const answer = () => outputFor(allowedActionsFixture, stated);
  return fullPullRequest({
    ...(row as T & { ci: string }),
    allowedActions: stated.allowedActions ?? answer().allowedActions,
    status: stated.status === undefined ? answer().status : stated.status,
    kind: stated.kind ?? answer().kind,
    outOfDate: outputFor(allowedActionsFixture, {
      forge: stated.forge,
      behind: stated.behind,
      empty: stated.empty,
    }).outOfDate,
  });
}

// A whole dashboard body around what a spec is about.
export const board = <T extends { pullRequests: object[] }>(over: T) =>
  dashboardBody({
    ...fullDashboard([]),
    ...over,
    pullRequests: over.pullRequests.map(answered),
  });

// The stream never connects, as a spec's aborted request never did.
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

// What every page here opens with: the stream dead until a test installs a
// fake one, the stream's watch call answered, and the filters left open as
// tests/server-fixture.ts left them.
export async function beforeOpening(page: Page) {
  window.EventSource = DeadSource as unknown as typeof EventSource;
  await page.route('**/api/v1/dashboard/stream/watch', (route) =>
    route.fulfill({ status: 204 }),
  );
  localStorage.setItem('forge-board-filters-open', 'yes');
  document.documentElement.setAttribute('data-filters-open', '');
}
