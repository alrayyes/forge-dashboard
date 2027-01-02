import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import * as fakeStream from '../../../../tests/fake-stream-helper';
import table from '../../../../tests/generated/forge-capabilities.json';
import { firstRefresh } from '../data/first-refresh.svelte.js';
import {
  AxeBuilder,
  expect,
  onHarness,
  type Page,
  test,
} from './pipeline-run-output-harness';

// #5739 and #5740: the server tells an open stream it is restarting, just
// before it closes it. The page says so calmly, names no forge, and clears the
// words when the stream is back. A read of its own that fails, or a first
// refresh still running, say the same (the pure rules are in updating.test.ts).
//
// Moved whole from tests/restarting-banner.spec.ts (#5931): one page over a
// stand-in server, with no navigation. The harness gives the test bodies the
// part of Playwright's API they were written in.

const installFakeStream = onHarness(fakeStream.installFakeStream);
const pushNamedStream = onHarness(fakeStream.pushNamedStream);
const closeStream = onHarness(fakeStream.closeStream);

// `forge-health-helper` and `server-fields-helper` import Playwright, so the
// entries are built here.
const forgeHealth = (
  forge: keyof typeof table.forges,
  over: Record<string, unknown> = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

// The harness does not reset what the first refresh left behind.
function forgetFirstRefresh() {
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  firstRefresh.waited = false;
  firstRefresh.startedAt = undefined;
}
test.beforeEach(async () => forgetFirstRefresh());

const row = {
  forge: 'github',
  repo: 'acme/app',
  number: 7,
  title: 'Add a thing',
  url: 'https://example.com/pull/7',
  author: 'alice',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
};

async function open(
  page: Page,
  state: { failing: boolean; body?: Record<string, unknown> } = {
    failing: false,
  },
) {
  await installFakeStream(page);
  // The page tells the server what it watches once rows are drawn.
  await page.route(
    (url) => url.pathname === '/api/v1/dashboard/stream/watch',
    (route) => route.fulfill({ status: 204 }),
  );
  await page.route(
    (url) => url.pathname === '/api/v1/dashboard',
    (route) =>
      state.failing
        ? route.fulfill({ status: 503, body: 'restarting' })
        : route.fulfill({
            json: dashboardBody({
              readIntervalSeconds: 1,
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('github')],
              pullRequests: [],
              issues: [],
              repos: [],
              hiddenDrafts: 0,
              ...state.body,
            }),
          }),
  );
  await page.goto('/pull-requests.html');
}

// The stream opens after the first read has answered, so the page may not be
// listening yet: send the event until it shows.
async function sayRestarting(page: Page) {
  await expect(async () => {
    await pushNamedStream(page, 'restarting', { restarting: true });
    await expect(banner(page)).toBeVisible({ timeout: 500 });
  }).toPass();
}

const banner = (page: Page) => page.locator('#error-banner');

test.describe('the restarting event (#5739)', () => {
  test('says Restarting, calmly, then clears when the stream reconnects', async ({
    page,
  }) => {
    await open(page);
    // The snapshot has no pull requests: its empty state says it is drawn.
    await expect(page.locator('#pr-empty')).toBeVisible();
    await expect(banner(page)).toHaveCount(0);

    await sayRestarting(page);
    await expect(banner(page)).toHaveText(/Restarting\. Back in a moment\./);
    await expect(banner(page)).toHaveAttribute('role', 'status');
    await expect(banner(page)).not.toContainText(/GitHub|Forgejo|unreachable/);

    // The server closes the stream; the page opens it again by itself.
    await closeStream(page);
    await expect(banner(page)).toHaveCount(0, { timeout: 10_000 });
  });

  test('a failed read does not replace the banner while it shows', async ({
    page,
  }) => {
    const state = { failing: false };
    await open(page, state);
    await sayRestarting(page);
    state.failing = true;
    // The poll runs every second now and fails; give it a few rounds. Only the
    // dashboard read is routed, so a refused answer is that read.
    await page.waitForResponse((r) => !r.ok());
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(banner(page)).toHaveText(/Restarting\./);
    await expect(banner(page)).not.toContainText('Could not refresh');
  });

  test('a read that fails says Updating, pauses actions, and clears when it answers', async ({
    page,
  }) => {
    const state = {
      failing: false,
      body: { pullRequests: [row] },
    };
    await open(page, state);
    const merge = page.getByRole('button', { name: 'Merge', exact: true });
    await expect(merge).toBeVisible();
    await expect(banner(page)).toHaveCount(0);

    state.failing = true;
    await expect(banner(page)).toHaveText(/Updating\. Back in a moment\./);
    await expect(banner(page)).not.toContainText(/backend|GitHub|Forgejo/);
    await expect(merge).toHaveCount(0);

    // The server is back: the next poll answers and the words go by themselves.
    state.failing = false;
    await expect(banner(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(merge).toBeVisible();
  });

  test('a read that keeps failing stops saying Updating: the real error, Retry and open actions', async ({
    page,
  }) => {
    const state = {
      failing: false,
      body: { pullRequests: [row] },
    };
    await open(page, state);
    const merge = page.getByRole('button', { name: 'Merge', exact: true });
    await expect(merge).toBeVisible();

    state.failing = true;
    await expect(banner(page)).toHaveText(/Updating\./);
    await expect(merge).toHaveCount(0);

    // The poll runs every second; a few failed reads in a row is an outage.
    await expect(banner(page)).toContainText('answered with an error (503)', {
      timeout: 15_000,
    });
    await expect(banner(page)).toHaveAttribute('role', 'alert');
    await expect(
      banner(page).getByRole('button', { name: 'Retry' }),
    ).toBeVisible();
    await expect(merge).toBeVisible();
  });

  test('a first refresh still running says Updating, not that a forge is unreachable', async ({
    page,
  }) => {
    const state = {
      failing: false,
      body: {
        firstRefreshDone: false,
        forges: [
          forgeHealth('github', { reachable: false, errorKind: 'unreachable' }),
        ],
      },
    };
    await open(page, state);
    await expect(banner(page)).toHaveText(/Updating\. Back in a moment\./);
    // The banner beside the loading skeleton has nothing for axe to flag.
    const cold = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(cold.violations).toEqual([]);

    // The first refresh finishes: the words go, and the forge is named.
    state.body = { ...state.body, firstRefreshDone: true };
    await expect(banner(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator('#forge-health-live')).toContainText(
      /unreachable/,
    );
  });

  test('ignores an event that is not exactly {"restarting":true}', async ({
    page,
  }) => {
    await open(page);
    // Only the exact event shows the banner, so a listening page proves itself
    // by the last one; the ones before it must have left nothing.
    await expect(async () => {
      await pushNamedStream(page, 'restarting', { restarting: false });
      await pushNamedStream(page, 'restarting', { restarting: true, more: 1 });
      await pushNamedStream(page, 'restarting', 'soon');
      await expect(banner(page)).toHaveCount(0);
      await pushNamedStream(page, 'restarting', { restarting: true });
      await expect(banner(page)).toBeVisible({ timeout: 500 });
    }).toPass();
  });

  for (const [name, size] of [
    ['desktop', { width: 1280, height: 800 }],
    ['390px', { width: 390, height: 844 }],
  ] as const) {
    test(`has no axe violations at ${name}, and says it in words`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await open(page);
      await sayRestarting(page);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
});
