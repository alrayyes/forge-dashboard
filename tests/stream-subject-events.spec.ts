import { expect, type Route } from '@playwright/test';
import {
  allowedActionsFor,
  kindFor,
  statusFor,
} from './allowed-actions-stand-in';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// A stream event names one subject, and the page updates only that row (#5255).
// The page's EventSource is stubbed so the test decides what arrives.

declare global {
  interface Window {
    __emit: (name: string, data: unknown) => void;
  }
}

interface MockPR {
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

function makePR(number: number, overrides: Partial<MockPR> = {}): MockPR {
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

function withKind(pr: MockPR) {
  return {
    ...pr,
    allowedActions: allowedActionsFor(pr),
    status: statusFor(pr),
    kind: kindFor(pr),
  };
}

async function stubStream(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    class StubEventSource {
      listeners = new Map<string, (e: { data: string }) => void>();
      onmessage: ((e: { data: string }) => void) | null = null;
      constructor() {
        (window as unknown as { __es: StubEventSource }).__es = this;
      }
      close() {}
      addEventListener(name: string, fn: (e: { data: string }) => void) {
        this.listeners.set(name, fn);
      }
    }
    (window as unknown as { EventSource: unknown }).EventSource =
      StubEventSource;
    window.__emit = (name, data) =>
      (window as unknown as { __es: StubEventSource }).__es.listeners.get(
        name,
      )?.({ data: JSON.stringify(data) });
  });
}

test.describe('stream events by subject', () => {
  const initial = [makePR(1), makePR(2), makePR(3)];

  test.beforeEach(async ({ page }) => {
    await stubStream(page);
    await page.route('**/api/v1/dashboard', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth('github', { repoCount: 2 })],
            pullRequests: initial.map(withKind),
            issues: [],
          }),
        ),
      }),
    );
    await page.goto('/pull-requests.html');
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
    await page.waitForFunction(
      () =>
        (
          window as unknown as { __es?: { listeners: Map<string, unknown> } }
        ).__es?.listeners.has('subject') === true,
    );
  });

  test('an event for one pull request leaves the other rows untouched', async ({
    page,
  }) => {
    // Rows that are redrawn lose this mark; rows that are kept keep it.
    await page.evaluate(() => {
      for (const row of document.querySelectorAll('#pr-rows .row'))
        (row as HTMLElement).dataset.kept = 'yes';
    });
    const changed = makePR(2, {
      title: 'Changed by event',
      updatedAt: initial[1].updatedAt,
    });
    await page.evaluate(
      (pullRequest) =>
        window.__emit('subject', {
          kind: 'pullRequest',
          forge: 'github',
          repo: 'alrayyes/forge-dashboard',
          number: 2,
          removed: false,
          pullRequest,
        }),
      withKind(changed),
    );

    await expect(page.locator('#pr-rows .row').nth(1)).toContainText(
      'Changed by event',
    );
    const kept = await page
      .locator('#pr-rows .row')
      .evaluateAll((rows) =>
        rows.map((r) => (r as HTMLElement).dataset.kept ?? ''),
      );
    expect(kept).toEqual(['yes', 'yes', 'yes']);
  });

  test('an event that removes a pull request drops its row only', async ({
    page,
  }) => {
    await page.evaluate(() =>
      window.__emit('subject', {
        kind: 'pullRequest',
        forge: 'github',
        repo: 'alrayyes/forge-dashboard',
        number: 1,
        removed: true,
      }),
    );
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    expect(
      await page.locator('#pr-rows .row .title-text').allTextContents(),
    ).toEqual([
      expect.stringContaining('Pull request 2'),
      expect.stringContaining('Pull request 3'),
    ]);
  });
});
