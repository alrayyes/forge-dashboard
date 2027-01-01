import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { openActionsDialog } from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// The axe scan of the assembled page with the details dialog open and a
// failed action in it. The rest of the dialog's footer is checked in
// web/src/lib/page/pr-dialog-actions.component.ts (#5931).

const now = new Date().toISOString();

function makePR(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'Add structured logging',
    url: 'https://example.com/42',
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: now,
    updatedAt: now,
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
    ...overrides,
  };
}

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

function snapshot(
  prs: Record<string, unknown>[],
  forges: Record<string, unknown>[] = [forgeHealth('github')],
) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges,
    pullRequests: prs,
    issues: [],
    repos: [],
    hiddenDrafts: 0,
  });
}

type Posted = { url: string; body: Record<string, unknown> };

// Serves the board from `current`, records every action POST and answers it
// with `answers[path]` (204 unless a spec says otherwise).
async function start(
  page: Page,
  prs: Record<string, unknown>[],
  answers: Record<string, { status: number; body?: unknown }> = {},
  forges?: Record<string, unknown>[],
) {
  const state = {
    current: prs,
    posted: [] as Posted[],
  };
  await page.addInitScript(() => {
    const w = window as unknown as {
      __streams: EventSource[];
      EventSource: typeof EventSource;
    };
    w.__streams = [];
    const Real = w.EventSource;
    w.EventSource = class extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        w.__streams.push(this);
      }
    };
  });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  for (const glob of ['**/api/v1/dashboard*', '**/api/v1/dashboard/refresh*'])
    await page.route(glob, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot(state.current, forges)),
      }),
    );
  await page.route('**/api/v1/pull-requests/details*', (route: Route) => {
    // The dialog first asks for the copy the server kept; nothing is kept
    // here, and only live reads count.
    if (route.request().url().includes('cached=true'))
      return route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'nothing kept' }),
      });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: {
            text: 'The description.',
            format: 'markdown',
            truncated: false,
            edited: false,
            reactions: noReactions,
          },
          comments: [],
          commentCount: 0,
          commentsTruncated: false,
          releaseNotes: null,
        }),
      ),
    });
  });
  await page.route(/\/api\/v1\/pull-requests\/[a-z-]+(\/cancel)?$/, (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'POST') return route.fallback();
    state.posted.push({
      url: url.pathname,
      body: route.request().postDataJSON(),
    });
    const answer = answers[url.pathname] ?? { status: 204 };
    // The server keeps an accepted branch update on the pull request until
    // a later fetch shows it caught up, so the next snapshot carries it.
    // Without it the page reads the refresh as "finished" and says so a
    // second time, whenever the refresh lands more than 30 ms after the
    // first line.
    if (
      url.pathname === '/api/v1/pull-requests/update-branch' &&
      answer.status < 300
    ) {
      const body = route.request().postDataJSON();
      const now = Date.now();
      state.current = state.current.map((pr) =>
        pr.number === body.number && pr.repo === body.fullName
          ? {
              ...pr,
              updateRequest: {
                phase: 'queued',
                requestedAt: new Date(now).toISOString(),
                expiresAt: new Date(now + 5 * 60_000).toISOString(),
              },
            }
          : pr,
      );
    }
    return route.fulfill({
      status: answer.status,
      contentType: 'application/json',
      body: answer.body === undefined ? '' : JSON.stringify(answer.body),
    });
  });
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row')).toHaveCount(prs.length);
  return state;
}

const row = (page: Page) => page.locator('#pr-rows .row').first();
const footer = (dialog: Locator) => dialog.locator('.details-footer');
const updateOf = (dialog: Locator) =>
  footer(dialog).getByRole('button', { name: 'Update branch', exact: true });

test(`has no axe-core violations in the open dialog (light and dark, every width)`, async ({
  page,
}) => {
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [1280, 390]) {
      await test.step(`${scheme} ${width}px`, async () => {
        await page.setViewportSize({ width, height: 800 });

        await page.emulateMedia({ colorScheme: scheme });

        await start(
          page,
          [
            makePR({
              behind: true,
              ci: 'pending',
              status: {
                code: 'blocked_by_protection',
                message: 'Waiting for CI to finish',
              },
              allowedActions: [
                {
                  action: 'merge',
                  blocked: {
                    code: 'blocked_by_protection',
                    message: 'Waiting for CI to finish',
                  },
                },
                { action: 'update_branch', primary: false },
                { action: 'auto_merge' },
                { action: 'close' },
              ],
            }),
          ],
          {
            '/api/v1/pull-requests/update-branch': {
              status: 500,
              body: { error: 'raw' },
            },
          },
        );

        const dialog = await openActionsDialog(row(page));

        await updateOf(dialog).click();

        await expect(
          dialog.locator('.details-feedback .row-feedback-line'),
        ).toContainText('Failed');

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();

        expect(results.violations).toEqual([]);
      });
    }
  }
});
