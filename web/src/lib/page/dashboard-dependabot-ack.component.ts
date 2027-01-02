import * as settling from '../../../../tests/settle-helper';
import { beforeOpening, board, forgeHealth } from './moved-spec-server';
import {
  AxeBuilder,
  expect,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/dependabot-ack.spec.ts (#5931): the real Bots page is
// mounted over a stand-in server.

// #1082: Dependabot reacts to an `@dependabot rebase` comment with a
// thumbs-up to say it got the command. The server looks for that reaction and
// puts `acknowledgedAt` on the pull request's botRequest; the row says so, and
// says plainly when nothing has come back after the wait. These tests play the
// server by putting the fields on the mocked snapshots, as bot-rebase-pickup
// does.

const settle = onHarness(settling.settle);

// `toast-helper` imports Playwright.
async function dismissToasts(page: Page) {
  const toasts = page.locator('#feedback-toasts .feedback-toast');
  await expect(toasts.first()).toBeVisible();
  while ((await toasts.count()) > 0) {
    await toasts
      .first()
      .getByRole('button', { name: /^Dismiss/ })
      .click();
  }
}

test.beforeEach(({ page }) => beforeOpening(page));

const COMMENT_URL =
  'https://github.com/alrayyes/forge-dashboard/pull/42#issuecomment-1001';

interface MockBotRequest {
  bot: string;
  action: string;
  phase: 'queued' | 'rebasing' | 'expired';
  requestedAt: string;
  expiresAt: string;
  acknowledgedAt?: string;
  commentUrl?: string;
}

function dependabotRequest(
  phase: MockBotRequest['phase'],
  extra: Partial<MockBotRequest> = {},
  requestedAgoMs = 0,
): MockBotRequest {
  const requestedAt = Date.now() - requestedAgoMs;
  return {
    bot: 'dependabot',
    action: 'rebase',
    phase,
    requestedAt: new Date(requestedAt).toISOString(),
    expiresAt: new Date(requestedAt + 10 * 60_000).toISOString(),
    ...extra,
  };
}

function makePR(botRequest?: MockBotRequest) {
  return {
    forge: 'github' as const,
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
    botRequest,
  };
}

function snapshot(pr: ReturnType<typeof makePR>) {
  return board({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth(pr.forge)],
    pullRequests: [pr],
    issues: [],
    repos: [],
    hiddenDrafts: 0,
  });
}

const row = (page: Page) => page.locator('#pr-rows .row').first();
const line = (page: Page) => row(page).locator('.row-feedback');
const chip = (page: Page) => row(page).locator('.wait-chip');

test.describe('Dependabot acknowledgment (#1082)', () => {
  let current: ReturnType<typeof makePR>;
  let posts = 0;

  test.beforeEach(async ({ page }) => {
    current = makePR();
    posts = 0;
    // A stream that connects and stays open, for a test to push over.
    await page.addInitScript(() => {
      const w = window as unknown as { __streams: EventSource[] };
      w.__streams = [];
      window.EventSource = class extends EventTarget {
        readyState = 1;
        constructor() {
          super();
          w.__streams.push(this as unknown as EventSource);
          queueMicrotask(() => this.dispatchEvent(new Event('open')));
        }
        close() {
          this.readyState = 2;
        }
      } as unknown as typeof EventSource;
    });
    const answer = (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot(current)),
      });
    await page.route('**/api/v1/dashboard*', answer);
    await page.route('**/api/v1/dashboard/refresh', answer);
    await page.route('**/api/v1/pull-requests/bot-rebase', (route) => {
      posts++;
      current = { ...current, botRequest: dependabotRequest('queued') };
      return route.fulfill({ status: 204 });
    });
    // Bot pull requests are on the Bots page, not the main list (#1192).
    await page.goto('/bots.html');
  });

  async function request(page: Page) {
    await row(page).getByRole('button', { name: 'Dependabot: Rebase' }).click();
    await expect(row(page).locator('.wait-chip')).toContainText(
      'Rebase requested',
    );
    await expect(
      row(page).getByRole('button', { name: 'Rebase requested' }),
    ).toHaveCount(0);
    // The server has answered 204, so nothing later overwrites the live region.
    await expect(page.locator('#feedback-toasts')).toContainText(
      'rebase requested.',
    );
  }

  async function push(page: Page, pr: ReturnType<typeof makePR>) {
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
  }

  async function expectNoViolations(page: Page) {
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  }

  test('before Dependabot reacts the row only says it was requested', async ({
    page,
  }) => {
    await request(page);

    const detail = chip(page).locator('.wait-chip-detail');
    await expect(chip(page).locator('.wait-chip-label')).toHaveText(
      'Rebase requested',
    );
    await expect(detail).toContainText('Dependabot');
    await expect(detail).not.toContainText('got it');
  });

  test('a thumbs-up from Dependabot shows as acknowledged, in words, and is announced once', async ({
    page,
  }) => {
    await request(page);
    current = {
      ...current,
      botRequest: dependabotRequest('queued', {
        acknowledgedAt: new Date().toISOString(),
        commentUrl: COMMENT_URL,
      }),
    };
    await push(page, current);

    // The words carry the meaning, not a colour or an icon.
    await expect(chip(page).locator('.wait-chip-detail')).toContainText(
      'Dependabot got it',
    );
    await expect(chip(page).locator('.wait-chip-tip')).toContainText(
      "hasn't pushed yet",
    );
    await expect(page.locator('#feedback-live')).toContainText(
      'Dependabot acknowledged your rebase.',
    );
    await expect(row(page).locator('.wait-chip')).toContainText(
      'Rebase requested',
    );
    await expect(
      row(page).getByRole('button', { name: 'Rebase requested' }),
    ).toHaveCount(0);
    await expectNoViolations(page);

    // The same record on the next snapshot changes nothing and says nothing.
    await page.evaluate(() => {
      const live = document.getElementById('feedback-live');
      if (live) live.textContent = '';
    });
    await push(page, current);
    await settle(page);
    // An announcement is written 30ms after it is asked for, so give a second
    // one the time to show up.
    await page.waitForTimeout(200);
    await expect(page.locator('#feedback-live')).toHaveText('');
  });

  test('a reload while acknowledged still shows it', async ({ page }) => {
    current = {
      ...current,
      botRequest: dependabotRequest(
        'queued',
        { acknowledgedAt: new Date().toISOString(), commentUrl: COMMENT_URL },
        90_000,
      ),
    };
    // Loading the page again mounts it over the same stand-in server.
    await page.goto('/bots.html');

    await expect(chip(page).locator('.wait-chip-detail')).toContainText(
      'Dependabot got it',
    );
  });

  test('no reply after the wait says so, with Ask again and a link to the comment', async ({
    page,
  }) => {
    await request(page);
    current = {
      ...current,
      botRequest: dependabotRequest(
        'expired',
        { commentUrl: COMMENT_URL },
        11 * 60_000,
      ),
    };
    await push(page, current);

    await expect(line(page)).toContainText('No reply from Dependabot yet');
    await dismissToasts(page);
    await expect(
      line(page).getByRole('button', { name: /^Ask again/ }),
    ).toBeVisible();
    await expect(
      line(page).getByRole('button', { name: /^Retry/ }),
    ).toHaveCount(0);
    const open = line(page).getByRole('link', { name: /^Open comment/ });
    await expect(open).toHaveAttribute('href', COMMENT_URL);
    await expectNoViolations(page);
  });

  test('Ask again sends the rebase command once more', async ({ page }) => {
    await request(page);
    current = {
      ...current,
      botRequest: dependabotRequest(
        'expired',
        { commentUrl: COMMENT_URL },
        11 * 60_000,
      ),
    };
    await push(page, current);

    // The toasts sit over the row's corner; clear them like a user would.
    const dismiss = page.getByRole('button', {
      name: /^Dismiss notification/,
    });
    while ((await dismiss.count()) > 0) await dismiss.first().click();
    await line(page)
      .getByRole('button', { name: /^Ask again/ })
      .click();

    await expect.poll(() => posts).toBe(2);
    await expect(chip(page).locator('.wait-chip-label')).toHaveText(
      'Rebase requested',
    );
  });

  test('no comment link is offered when the server has not found the comment', async ({
    page,
  }) => {
    await request(page);
    current = {
      ...current,
      botRequest: dependabotRequest('expired', {}, 11 * 60_000),
    };
    await push(page, current);

    await expect(line(page)).toContainText('No reply from Dependabot yet');
    await expect(
      line(page).getByRole('link', { name: /^Open comment/ }),
    ).toHaveCount(0);
  });
});
