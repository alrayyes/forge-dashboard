import {
  installFakeStream as installOnPlaywright,
  pushStream as pushOnPlaywright,
} from '../../../../tests/fake-stream-helper';
import { beforeOpening, board, forgeHealth } from './moved-spec-server';
import {
  expect,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/update-branch-request.spec.ts (#5931):
// the real Pull requests page is mounted over a stand-in server.
// `page.reload()` is mounting the page again.

const installFakeStream = onHarness(installOnPlaywright);
const pushStream = onHarness(pushOnPlaywright);
// tests/toast-helper.ts, which imports Playwright.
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

// #982: the server owns an Update branch the forge accepted. Each pull
// request in a snapshot carries `updateRequest` (queued, or expired after
// five minutes still behind) until a later fetch shows the branch caught up,
// and the page only draws it. These tests play the server by putting that
// field on the mocked snapshots.

interface MockUpdateRequest {
  phase: 'queued' | 'expired';
  requestedAt: string;
  expiresAt: string;
}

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
  updateRequest?: MockUpdateRequest;
}

function updateRequest(
  phase: MockUpdateRequest['phase'],
  requestedAgoMs = 0,
): MockUpdateRequest {
  const requestedAt = Date.now() - requestedAgoMs;
  return {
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
    title: 'A pull request',
    url: 'https://github.com/alrayyes/forge-dashboard/pull/42',
    author: 'claude',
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

function snapshot(pr: MockPR) {
  return board({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth(pr.forge)],
    pullRequests: [pr],
    issues: [],
  });
}

const row = (page: Page) => page.locator('#pr-rows .row').first();
const line = (page: Page) => row(page).locator('.row-feedback');
const chip = (page: Page) => row(page).locator('.wait-chip-label');

test.describe('update branch request from the server', () => {
  // What the mocked dashboard currently answers with: a test changes it to
  // play the server.
  let current: MockPR;

  test.beforeEach(async ({ page }) => {
    current = makePR();
    await installFakeStream(page);
    const answer = (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot(current)),
      });
    await page.route('**/api/v1/dashboard*', answer);
    await page.route('**/api/v1/dashboard/refresh', answer);
    // The server records the request before it answers 202, so every
    // snapshot after that carries it.
    await page.route(
      '**/api/v1/pull-requests/update-branch',
      (route: Route) => {
        current = { ...current, updateRequest: updateRequest('queued') };
        return route.fulfill({ status: 202 });
      },
    );
  });

  async function click(page: Page) {
    await row(page).getByRole('button', { name: 'Update branch' }).click();
    await expect(chip(page)).toHaveText('Updating branch');
    await expect(
      row(page).getByRole('button', { name: 'Queued…' }),
    ).toHaveCount(0);
    await expect(page.locator('#feedback-toasts')).toContainText(
      'Branch update requested.',
    );
  }

  async function push(page: Page, pr: MockPR) {
    await pushStream(page, snapshot(pr));
  }

  // The page has handled everything already delivered to it: a rendered
  // frame later, a handler that was going to change the row has done so.
  // This is a render flush, not a delay.
  async function settle(page: Page) {
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  }

  test('a reload mid-wait still shows the Updating branch chip', async ({
    page,
  }) => {
    await page.goto('/pull-requests.html');
    await click(page);
    await page.goto('/pull-requests.html');

    await expect(chip(page)).toHaveText('Updating branch');
    await expect(
      row(page).getByRole('button', { name: 'Queued…' }),
    ).toHaveCount(0);
    await expect(
      row(page).getByRole('button', { name: 'Update branch' }),
    ).toHaveCount(0);
    await expect(chip(page)).toHaveText('Updating branch');
  });

  test('a request seen only in the snapshot starts the row state', async ({
    page,
  }) => {
    current = { ...current, updateRequest: updateRequest('queued', 30_000) };
    await page.goto('/pull-requests.html');

    await expect(chip(page)).toHaveText('Updating branch');
    await expect(
      row(page).getByRole('button', { name: 'Queued…' }),
    ).toHaveCount(0);
  });

  test('a queued record on the next snapshot keeps the row Queued', async ({
    page,
  }) => {
    await page.goto('/pull-requests.html');
    await click(page);
    await push(page, current);
    await settle(page);
    await expect(chip(page)).toHaveText('Updating branch');
    await expect(
      row(page).getByRole('button', { name: 'Queued…' }),
    ).toHaveCount(0);
    await expect(page.locator('#feedback-toasts .feedback-toast')).toHaveCount(
      1,
    );
  });

  test('the row finishes once the record is gone and the pull request is no longer behind', async ({
    page,
  }) => {
    await page.goto('/pull-requests.html');
    await click(page);
    current = { ...current, behind: false, updateRequest: undefined };
    await push(page, current);

    await expect(
      row(page).getByRole('button', { name: 'Queued…' }),
    ).toHaveCount(0);
    await expect(
      row(page).getByRole('button', { name: 'Update branch' }),
    ).toHaveCount(0);
    await expect(page.locator('#feedback-toasts')).toContainText(
      'Branch updated.',
    );
  });

  test('expired in the snapshot shows the timed-out line and a toast, once', async ({
    page,
  }) => {
    await page.goto('/pull-requests.html');
    await click(page);
    current = {
      ...current,
      updateRequest: updateRequest('expired', 5 * 60_000),
    };
    await push(page, current);

    await expect(line(page)).toContainText('Timed out');
    const toasts = page.locator(
      '#feedback-toasts .feedback-toast[data-kind="error"]',
    );
    await expect(toasts).toHaveCount(1);
    await expect(toasts).not.toContainText(/five minutes|5 minutes/i);
    // The row's line is up beside the toast, with the actions.
    await expect(line(page)).toBeVisible();
    await dismissToasts(page);
    await expect(
      line(page).getByRole('button', { name: 'Retry' }),
    ).toBeVisible();
    await expect(
      row(page).getByRole('button', { name: 'Update branch' }),
    ).toBeEnabled();

    // The same expired record on the next snapshot says nothing new.
    await push(page, current);
    await settle(page);
    await expect(toasts).toHaveCount(0);
    await expect(
      row(page).getByRole('button', { name: 'Update branch' }),
    ).toBeEnabled();
  });

  test('Retry on an expired request asks again', async ({ page }) => {
    await page.goto('/pull-requests.html');
    await click(page);
    current = {
      ...current,
      updateRequest: updateRequest('expired', 5 * 60_000),
    };
    await push(page, current);
    // The toasts sit over the row's corner; clear them like a user would.
    const dismiss = page.getByRole('button', {
      name: /^Dismiss notification/,
    });
    while ((await dismiss.count()) > 0) await dismiss.first().click();
    await line(page).getByRole('button', { name: 'Retry' }).click();

    await expect(chip(page)).toHaveText('Updating branch');
    await expect(
      row(page).getByRole('button', { name: 'Queued…' }),
    ).toHaveCount(0);
  });

  // #1124: Update branch asks for a refresh once the server answers 202. That
  // answer carries the queued record. If a pushed snapshot with the request
  // expired lands first, the late answer must not draw it as queued again.
  test('a refresh answer older than a pushed snapshot cannot undo it', async ({
    page,
  }) => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let staleBody = '';
    await page.route('**/api/v1/dashboard/refresh', async (route: Route) => {
      staleBody = JSON.stringify(snapshot(current));
      await gate;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: staleBody,
      });
    });

    await page.goto('/pull-requests.html');
    await row(page).getByRole('button', { name: 'Update branch' }).click();
    await expect(chip(page)).toHaveText('Updating branch');
    await expect(
      row(page).getByRole('button', { name: 'Queued…' }),
    ).toHaveCount(0);
    await expect.poll(() => staleBody).not.toBe('');

    current = {
      ...current,
      updateRequest: updateRequest('expired', 5 * 60_000),
    };
    await push(page, current);
    await expect(line(page)).toContainText('Timed out');

    const answered = page.waitForResponse('**/api/v1/dashboard/refresh');
    release();
    await answered;
    await settle(page);
    await expect(line(page)).toContainText('Timed out');
    await dismissToasts(page);
    await expect(
      line(page).getByRole('button', { name: 'Retry' }),
    ).toBeVisible();
    await expect(
      row(page).getByRole('button', { name: 'Queued…' }),
    ).toHaveCount(0);
  });

  test('an expired record found after a reload is not drawn as queued', async ({
    page,
  }) => {
    current = {
      ...current,
      updateRequest: updateRequest('expired', 6 * 60_000),
    };
    await page.goto('/pull-requests.html');

    await expect(
      row(page).getByRole('button', { name: 'Update branch' }),
    ).toBeEnabled();
    await expect(page.locator('#feedback-toasts .feedback-toast')).toHaveCount(
      0,
    );
  });
});

// #6430: once the server has taken an Update branch, the wait holds nothing.
// The rows still don't move under the pointer.
test.describe('the other rows while an accepted Update branch waits', () => {
  const first = () => makePR({ title: 'Being updated' });
  const second = () =>
    makePR({ number: 43, title: 'Another one', behind: false });
  const third = () =>
    makePR({ number: 44, title: 'Newly opened', behind: false });

  const rows = (pullRequests: MockPR[]) =>
    board({
      generatedAt: new Date().toISOString(),
      forges: [forgeHealth('github')],
      pullRequests,
      issues: [],
    });

  const titles = (page: Page) => page.locator('#pr-rows > .row .title');
  const push = (page: Page, pullRequests: MockPR[]) =>
    pushStream(page, rows(pullRequests));

  // Clicks Update branch and waits for the re-read that follows, which
  // answers with the rows the other way round.
  async function sendUpdate(page: Page) {
    await installFakeStream(page);
    const waiting = { ...first(), updateRequest: updateRequest('queued') };
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      route.fulfill({ json: rows([first(), second()]) }),
    );
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({ json: rows([second(), waiting]) }),
    );
    await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
      route.fulfill({ status: 202 }),
    );
    await page.goto('/pull-requests.html');
    await expect(titles(page)).toHaveText([
      '#42 Being updated',
      '#43 Another one',
    ]);
    const reread = page.waitForResponse('**/api/v1/dashboard/refresh');
    await page.getByRole('button', { name: 'Update branch' }).click();
    await reread;
    return waiting;
  }

  test('they update in place and wait to move until the pointer leaves', async ({
    page,
  }) => {
    const waiting = await sendUpdate(page);
    // Focus on the clicked button would hold the list too; this test is
    // about the pointer alone.
    await page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.blur(),
    );

    await push(page, [
      third(),
      { ...second(), title: 'Another one, renamed' },
      waiting,
    ]);

    await expect(titles(page)).toHaveText([
      '#42 Being updated',
      '#43 Another one, renamed',
    ]);
    await page.mouse.move(0, 0);
    await expect(titles(page)).toHaveText([
      '#44 Newly opened',
      '#43 Another one, renamed',
      '#42 Being updated',
    ]);
  });

  test('Update all moves no row under the pointer', async ({ page }) => {
    await installFakeStream(page);
    const behind = () => [first(), { ...second(), behind: true }];
    const queued = behind().map((pr) => ({
      ...pr,
      updateRequest: updateRequest('queued'),
    }));
    let answer = () => {};
    const gate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      route.fulfill({ json: rows(behind()) }),
    );
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({ json: rows([third(), ...queued]) }),
    );
    await page.route(
      '**/api/v1/pull-requests/update-branch',
      async (route: Route) => {
        await gate;
        await route.fulfill({ status: 202 });
      },
    );
    await page.goto('/pull-requests.html');
    await page.getByRole('button', { name: 'Update all (2)' }).click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Update 2 pull requests$/ })
      .click();
    await titles(page).first().hover();

    const reread = page.waitForResponse('**/api/v1/dashboard/refresh');
    answer();
    await reread;
    await expect(
      page.locator('#pr-rows').getByText('Updating branch', { exact: true }),
    ).toHaveCount(2);
    await expect(titles(page)).toHaveText([
      '#42 Being updated',
      '#43 Another one',
    ]);
  });
});
