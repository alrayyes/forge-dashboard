import { expect, type Page, type Route } from '@playwright/test';
import {
  allowedActionsFor,
  kindFor,
  statusFor,
} from './allowed-actions-stand-in';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';

// What the specs that stub the live stream share: the page's EventSource is
// replaced so the test decides exactly when a snapshot arrives.

declare global {
  interface Window {
    __push: (data: unknown) => void;
  }
}

export interface MockPR {
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  ci: string;
  labels: { name: string; color: string }[];
  createdAt: string;
  updatedAt: string;
  mergeStatus: string;
  behind: boolean;
  authorUrl?: string;
}

export function makePR(
  number: number,
  overrides: Partial<MockPR> = {},
): MockPR {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date(Date.now() - number * 3600_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 60_000).toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    ...overrides,
  };
}

export function snapshot(prs: MockPR[]) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github', { repoCount: 2 })],
    // This spec stubs the whole stream, so the stand-in can't enrich what it
    // pushes: state the server's answer here.
    pullRequests: prs.map((pr) => ({
      ...pr,
      allowedActions: allowedActionsFor(pr),
      // And the status (#1375), or every row reads as changed against the
      // enriched first fetch.
      status: statusFor(pr),
      // Same for the kind (#716).
      kind: kindFor(pr),
    })),
    issues: [],
  });
}

export async function push(page: Page, prs: MockPR[]) {
  // The rows can render from the first fetch before the dashboard has
  // attached its stream handler; a push that lands in that gap is dropped
  // and the updates bar never appears (#736).
  await page.waitForFunction(
    () =>
      (window as unknown as { __es?: { onmessage: unknown } }).__es
        ?.onmessage != null,
  );
  await page.evaluate((data) => window.__push(data), snapshot(prs));
}

export async function titles(page: Page): Promise<string[]> {
  return page.locator('#pr-rows .row .title-text').allTextContents();
}

export async function stubStream(page: Page) {
  // The stub has to be in place before the dashboard opens its stream.
  await page.addInitScript(() => {
    class StubEventSource {
      onmessage: ((e: { data: string }) => void) | null = null;
      constructor() {
        (window as unknown as { __es: StubEventSource }).__es = this;
      }
      close() {}
      addEventListener() {}
    }
    (window as unknown as { EventSource: unknown }).EventSource =
      StubEventSource;
    window.__push = (data) =>
      (window as unknown as { __es: StubEventSource }).__es.onmessage?.({
        data: JSON.stringify(data),
      });
  });
}

export async function openInitial(page: Page, initial: MockPR[], count = 2) {
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(initial)),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row')).toHaveCount(count);
}
