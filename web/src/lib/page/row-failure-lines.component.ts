// A failure line on a row (#752): one plain sentence, never the raw error
// string, with Dismiss, Retry only where it can pass, and wrapping on a phone.
// Moved whole from tests/row-failure-lines.spec.ts (#5931): the pull request
// list only reads what a stand-in /api/v1/dashboard and its action routes
// answer. The harness gives the test bodies the part of Playwright's API they
// were written in.
import {
  allowedActionsFixture,
  installAllowedActionsStandIn,
  outputFor,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import capabilities from '../../../../tests/generated/forge-capabilities.json';
import {
  AxeBuilder,
  expect,
  type Locator,
  openActionsDialog,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// `forge-health-helper`, `toast-helper` and `actions-dialog-helper` import
// Playwright, so what these tests use of them is here.
const forgeHealth = (forge: 'forgejo') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

async function dismissToasts(page: Page) {
  const toasts = page.locator('#feedback-toasts .feedback-toast');
  await expect(toasts.first()).toBeVisible();
  while (toasts.all().length > 0) {
    await toasts
      .first()
      .getByRole('button', { name: /^Dismiss/ })
      .click();
  }
}

async function closeFromPill(dialog: Locator) {
  const pill = dialog.locator('#details-state-pill');
  await pill.click();
  await expect(pill).toHaveAttribute('aria-expanded', 'true');
  await dialog
    .getByRole('menuitem', { name: 'Close pull request', exact: true })
    .click();
}

async function closeActionsDialog(dialog: Locator) {
  // The dialog can rebuild under the click, which drops that click, so ask
  // again until it is gone.
  await expect(async () => {
    if (dialog.all().length === 0) return;
    await dialog
      .getByRole('button', { name: 'Close details' })
      .click({ force: true });
    await expect(dialog).toBeHidden({ timeout: 1_000 });
  }).toPass();
}

async function viaActionsDialog(
  row: Locator,
  act: (dialog: Locator) => Promise<void>,
) {
  const dialog = await openActionsDialog(row);
  await act(dialog);
  await closeActionsDialog(dialog);
}

// What tests/fixtures.ts and tests/server-fixture.ts set up for every page: the
// stand-in for the server's `allowedActions`, a linked forge, the Related band
// and the filters left open, and a live stream that connects and says nothing.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/setup', (route: Route) =>
    route.fulfill({ json: { refreshed: true } }),
  );
  // The open stream's note of which rows are on screen, which the server takes.
  await page.route('**/api/v1/dashboard/stream/watch', (route: Route) =>
    route.fulfill({ status: 204 }),
  );
  await page.addInitScript(() => {
    installAllowedActionsStandIn(allowedActionsFixture, outputFor);
    localStorage.setItem('related-band-open', 'true');
    localStorage.setItem('forge-board-filters-open', 'yes');
    window.EventSource = class extends EventTarget {
      readyState = 1;
      constructor() {
        super();
        queueMicrotask(() => this.dispatchEvent(new Event('open')));
      }
      close() {
        this.readyState = 2;
      }
    } as unknown as typeof EventSource;
  });
});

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
}

function makePR(overrides: Partial<MockPR> = {}): MockPR {
  return {
    forge: 'forgejo',
    repo: 'someone/some-repo',
    number: 42,
    title: 'A pull request',
    url: 'https://example.com/42',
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

function snapshot(prs: MockPR[]) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('forgejo')],
    pullRequests: prs,
    issues: [],
  });
}

const RAW =
  'dashboard: update pull request: forgejo: POST /repos/someone/some-repo/pulls/42/update: {"message":"","url":"https://forge.example/api/swagger"}';

const row = (page: Page) => page.locator('#pr-rows .row').first();
const line = (page: Page) => row(page).locator('.row-feedback-line');

async function prepare(
  page: Page,
  failure: { status: number; body: unknown },
  prs: MockPR[] = [makePR()],
) {
  let current = prs;
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(current)),
    }),
  );
  await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
    route.fulfill({
      status: failure.status,
      contentType: 'application/json',
      body: JSON.stringify(failure.body),
    }),
  );
  await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(current)),
    }),
  );
  await page.goto('/pull-requests.html');
  return (next: MockPR[]) => {
    current = next;
  };
}

async function fail(page: Page) {
  await row(page).getByRole('button', { name: 'Update branch' }).click();
  await expect(line(page)).toContainText('Failed');
}

test.describe('row failure lines (#752)', () => {
  test('a raw server error never reaches the row or the toast', async ({
    page,
  }) => {
    await prepare(page, { status: 500, body: { error: RAW } });
    await fail(page);

    const shown = `${await row(page).innerText()}\n${await page.locator('#feedback-toasts').innerText()}`;
    expect(shown).not.toMatch(
      /dashboard:|forgejo:|\/repos\/|https?:\/\/|swagger|\{"/,
    );
    await expect(line(page)).toContainText(
      'The forge refused this action and gave no reason.',
    );
  });

  test('an empty or unparsable answer reads as the same plain sentence', async ({
    page,
  }) => {
    await prepare(page, { status: 500, body: { message: '' } });
    await fail(page);
    await expect(line(page)).toContainText(
      'The forge refused this action and gave no reason.',
    );
  });

  test('a failure line has a Dismiss button, and the line goes away', async ({
    page,
  }) => {
    await prepare(page, { status: 500, body: { error: RAW } });
    await fail(page);

    await dismissToasts(page);
    await line(page)
      .getByRole('button', { name: /^Dismiss/ })
      .click();
    await expect(page.locator('#pr-rows .row-feedback-line')).toHaveCount(0);
  });

  test('the line clears by itself once a snapshot shows the pull request gone', async ({
    page,
  }) => {
    const setSnapshot = await prepare(page, {
      status: 500,
      body: { error: RAW },
    });
    await fail(page);

    setSnapshot([]);
    await page.locator('#force-refresh-button').click();
    await expect(page.locator('#pr-rows .row')).toHaveCount(0);
    await expect(page.locator('#pr-rows .row-feedback-line')).toHaveCount(0);
  });

  test('acting on the row again clears the earlier failure line', async ({
    page,
  }) => {
    await prepare(page, { status: 500, body: { error: RAW } });
    // Held open, so the Closing… line stays put while it's asserted on: an
    // instant answer clears the line between the assertions (#803).
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/pull-requests/close', async (route: Route) => {
      await held;
      return route.fulfill({ status: 204 });
    });
    await fail(page);

    // A different action on the same row: its own start replaces the old
    // failure rather than stacking a second line beside it.
    await viaActionsDialog(row(page), async (dialog) => {
      await closeFromPill(dialog);
    });
    // The close is a wait, so it is a chip now, and the old failure line
    // is gone rather than stacked beside it.
    await expect(row(page).locator('.wait-chip .wait-chip-label')).toHaveText(
      'Closing',
    );
    await expect(line(page)).toHaveCount(0);
    release();
  });

  test('Retry shows for a transient failure, not for one that cannot pass', async ({
    page,
  }) => {
    await prepare(page, { status: 502, body: { error: RAW } });
    await fail(page);
    await dismissToasts(page);
    await expect(
      line(page).getByRole('button', { name: /^Retry/ }),
    ).toBeVisible();

    await page.unroute('**/api/v1/pull-requests/update-branch');
    await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
      route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          error: RAW,
          code: 'permission',
          message: 'The token lacks permission.',
        }),
      }),
    );
    await line(page)
      .getByRole('button', { name: /^Retry/ })
      .click();
    await expect(page.locator('#feedback-toasts')).toContainText('permission');
    await expect(
      page.locator('#pr-rows').getByRole('button', { name: /^Retry/ }),
    ).toHaveCount(0);
  });

  // A forge failing on its own side passes by itself whatever 5xx it used, so
  // the line offers Retry and clears itself, as for an answer that never came.
  // The status is 500 on purpose: only the page's reading of the code
  // `forge_error` can make that a failure worth trying again.
  test("a forge's own server error offers Retry, whichever 5xx it came with", async ({
    page,
  }) => {
    const sentence = 'The forge had a server error. Try again in a moment.';
    await prepare(page, {
      status: 500,
      body: { error: sentence, code: 'forge_error', message: sentence },
    });
    await fail(page);

    await expect(line(page)).toContainText(sentence);
    await dismissToasts(page);
    await expect(
      line(page).getByRole('button', { name: /^Retry/ }),
    ).toBeVisible();
  });

  test('on a phone the line wraps, its buttons are 44px tall and axe finds nothing', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await prepare(page, { status: 502, body: { error: RAW } });
    await fail(page);
    await dismissToasts(page);

    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(scrollWidth).toBeLessThanOrEqual(375);
    const lineBox = await line(page).boundingBox();
    expect(lineBox?.x ?? 0).toBeGreaterThanOrEqual(0);
    expect((lineBox?.x ?? 0) + (lineBox?.width ?? 0)).toBeLessThanOrEqual(375);
    for (const name of [/^Retry/, /^Dismiss/]) {
      const box = await line(page).getByRole('button', { name }).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
