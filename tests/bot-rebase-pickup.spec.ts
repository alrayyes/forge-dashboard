import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #707: after a Dependabot or Renovate rebase request the row says the
// request went out, that the bot picks it up in its own time, and when it
// has. The wait is on the bot, not on the dashboard's own refresh, so the
// copy says so; the "45s ago" ticker stays out of the announced text the
// same way the refresh countdown does (#714). Since #1229 the row says it
// with its waiting chip.
//
// Only what needs the built app is here: the reload, and the axe scan of the
// whole page. The rest is web/src/lib/bot-rebase-pickup.component.ts (#5931).
//
// The server owns the request (#808): each pull request in a snapshot
// carries `botRequest`, and the page only draws it. These tests play the
// server by putting that field on the mocked snapshots. The page clears a
// request when a later snapshot no longer has it.

interface MockPR {
  forge: 'github' | 'forgejo';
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
  botRequest?: MockBotRequest;
}

interface MockBotRequest {
  bot: string;
  action: string;
  phase: 'queued' | 'rebasing' | 'expired';
  requestedAt: string;
  expiresAt: string;
}

function botRequest(
  bot: string,
  phase: MockBotRequest['phase'],
  requestedAgoMs = 0,
): MockBotRequest {
  const requestedAt = Date.now() - requestedAgoMs;
  return {
    bot,
    action: 'rebase',
    phase,
    requestedAt: new Date(requestedAt).toISOString(),
    expiresAt: new Date(requestedAt + 5 * 60_000).toISOString(),
  };
}

function makePR(overrides: Partial<MockPR> = {}): MockPR {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'Bump a dependency',
    url: 'https://github.com/alrayyes/forge-dashboard/pull/42',
    author: 'dependabot',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: true,
    ...overrides,
  };
}

function snapshot(pr: MockPR, generatedAt = new Date().toISOString()) {
  return dashboardBody({
    generatedAt,
    forges: [forgeHealth(pr.forge)],
    pullRequests: [pr],
    issues: [],
  });
}

const bots = [
  {
    bot: 'Dependabot',
    id: 'dependabot',
    pr: makePR(),
    endpoint: '**/api/v1/pull-requests/bot-rebase',
    button: 'Dependabot: Rebase',
    tip: 'Dependabot acts on its own schedule, usually within a few minutes. No need to ask again.',
  },
  {
    bot: 'Renovate',
    id: 'renovate',
    pr: makePR({ author: 'renovate[bot]' }),
    endpoint: '**/api/v1/pull-requests/bot-rebase',
    button: 'Renovate: Rebase',
    tip: 'Renovate acts on its own schedule, usually within a few minutes. The rebase label is set. No need to ask again.',
  },
];

const row = (page: Page) => page.locator('#pr-rows .row').first();
const chip = (page: Page) => row(page).locator('.wait-chip');
const label = (page: Page) => chip(page).locator('.wait-chip-label');

for (const b of bots) {
  test.describe(`bot rebase pickup: ${b.bot}`, () => {
    // What the mocked dashboard currently answers with: a test changes it
    // to play the bot acting.
    let current: MockPR;
    // Behaviour that doesn't depend on the bot runs for Dependabot only
    // (#1380). A test that reads a bot's own string, endpoint or button
    // runs for both.
    const shared = b.id === 'dependabot';

    test.beforeEach(async ({ page }) => {
      current = { ...b.pr };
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
      const answer = (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(snapshot(current)),
        });
      await page.route('**/api/v1/dashboard*', answer);
      await page.route('**/api/v1/dashboard/refresh', answer);
      // The server records the request before it answers 204, so every
      // snapshot after that carries it.
      await page.route(b.endpoint, (route: Route) => {
        current = { ...current, botRequest: botRequest(b.id, 'queued') };
        return route.fulfill({ status: 204 });
      });
      // Bot pull requests are on the Bots page, not the main list (#1192).
      // Each test loads it itself, once the routes above are installed.
    });

    async function request(page: Page) {
      await row(page).getByRole('button', { name: b.button }).click();
      await expect(row(page).locator('.wait-chip')).toContainText(
        'Rebase requested',
      );
      await expect(
        row(page).getByRole('button', { name: 'Rebase requested' }),
      ).toHaveCount(0);
      // The request itself has been accepted before a test plays the bot.
      await expect(page.locator('#feedback-toasts')).toContainText(
        'rebase requested.',
      );
    }

    async function push(page: Page, pr: MockPR) {
      await page.evaluate(
        (data) => {
          const w = window as unknown as { __streams: EventSource[] };
          // No stream means nothing was delivered, and a check that nothing
          // changed would pass for that reason.
          if (w.__streams.length === 0) throw new Error('no stream is open');
          for (const stream of w.__streams)
            stream.onmessage?.(new MessageEvent('message', { data }));
        },
        JSON.stringify(snapshot(pr)),
      );
      // The handler is synchronous, so it finished inside evaluate(). Two
      // frames let layout settle, so a check that something did not change
      // looks at the finished page.
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
    }

    test('a requested rebase shows the chip and no button, what happens next and how long ago', async ({
      page,
    }) => {
      await page.goto('/bots.html');
      // No pill says the row is behind (#8472).
      await expect(row(page).locator('.merge-pill.behind')).toHaveCount(0);
      await expect(row(page).getByText('Out of date')).toHaveCount(0);
      await request(page);

      await expect(label(page)).toHaveText('Rebase requested');
      await expect(chip(page).locator('.wait-chip-detail')).toContainText(
        b.bot,
      );
      await expect(chip(page).locator('.wait-chip-tip')).toHaveText(b.tip);
      await expect(chip(page).locator('.feedback-requested')).toHaveText(
        /\d+s ago/,
      );
      // No banner: the chip carries the message.
      await expect(page.locator('#status-banner')).toHaveCount(0);
    });

    // #808: the request lives on the server, so a reload mid-wait still
    // shows it, and the age on the chip counts from when it was
    // asked, not from when the page loaded.
    test('a reload mid-wait still shows the request', async ({ page }) => {
      await page.goto('/bots.html');
      await request(page);
      await page.reload();

      await expect(row(page).locator('.wait-chip')).toContainText(
        'Rebase requested',
      );
      await expect(
        row(page).getByRole('button', { name: 'Rebase requested' }),
      ).toHaveCount(0);
      await expect(label(page)).toHaveText('Rebase requested');
      await expect(chip(page).locator('.wait-chip-tip')).toHaveText(b.tip);
    });

    if (shared) {
      test('has no axe violations when requested or rebasing, and none relies on colour alone', async ({
        page,
      }) => {
        await page.goto('/bots.html');
        const scan = async () => {
          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(results.violations).toEqual([]);
        };
        await request(page);
        await expect(label(page)).toHaveText('Rebase requested');
        await scan();

        current = {
          ...current,
          behind: false,
          botRequest: botRequest(b.id, 'rebasing'),
        };
        await push(page, current);
        // Words and an icon, not just a tint: the state is in the text of both.
        await expect(label(page)).toHaveText('Rebasing');
        await expect(chip(page).locator('.wait-chip-tip')).toContainText(
          'picked this up',
        );
        await scan();
      });
    }
  });
}
