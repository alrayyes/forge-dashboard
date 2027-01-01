import { afterEach } from 'vitest';
import {
  allowedActionsFixture,
  installAllowedActionsStandIn,
  outputFor,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import table from '../../../../tests/generated/forge-capabilities.json';
import * as settling from '../../../../tests/settle-helper';
import {
  AxeBuilder,
  expect,
  type Locator,
  onHarness,
  openActionsDialog,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved from tests/queued-action-feedback.spec.ts (#5931): the pull request
// and Bots views only read what a stand-in server answers. The axe scan of the
// whole built page stays in that spec. The harness gives the test bodies the
// part of Playwright's API they were written in.

// #680, #714: Update branch, Dependabot rebase and Renovate rebase all
// answer with "Queued…" the instant they're clicked and hold that state
// until the next refresh (or a failure). The row says so with its waiting
// chip (#1229), and Update branch's counts down to the next poll; a toast
// carries the same events. The top banner is not used.

const settle = onHarness(settling.settle);

// `forge-health-helper`, `actions-dialog-helper` and `toast-helper` import
// Playwright, so what this file needs of them is here.
type Forge = keyof typeof table.forges;

const forgeHealth = (forge: Forge) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

const detailsDialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Pull request details/ });

const moreActions = (page: Page) =>
  detailsDialog(page).getByRole('button', { name: 'More actions' });

async function chooseFromMenu(page: Page, name: string) {
  await moreActions(page).click();
  await page.getByRole('menuitem', { name }).click();
}

// Opens the ⋯ menu if it is closed, so a run of checks can follow.
async function openMoreActions(page: Page) {
  const button = moreActions(page);
  // No actions for it, no button: the checks that follow find nothing.
  if (button.all().length === 0) return;
  if ((await button.one()).getAttribute('aria-expanded') !== 'true')
    await button.click();
}

async function closeActionsDialog(dialog: Locator) {
  await dialog.getByRole('button', { name: 'Close details' }).click();
  await expect(dialog).toBeHidden();
}

async function viaActionsDialog(row: Locator, act: () => Promise<void>) {
  const dialog = await openActionsDialog(row);
  await act();
  await closeActionsDialog(dialog);
}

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

// The page starts as tests/server-fixture and tests/fixtures.ts start it: the
// Related band open, a linked forge, a live stream that connects and stays
// open, and the server's `allowedActions` filled in on every snapshot, pushed
// ones included.
test.beforeEach(async ({ page }) => {
  localStorage.setItem('related-band-open', 'true');
  await page.route('**/api/v1/setup', (route: Route) =>
    route.fulfill({ json: { refreshed: true } }),
  );
  // The board says what it is watching on the stream it opened.
  await page.route('**/api/v1/dashboard/stream/watch', (route: Route) =>
    route.fulfill({ status: 204 }),
  );
  await page.addInitScript(() => {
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
    installAllowedActionsStandIn(allowedActionsFixture, outputFor);
  });
});

// Taken before page.clock.install() fakes the timers: the mock's delay has to
// run in real time, or runFor would deliver the response and redraw the row.
const realSetTimeout = window.setTimeout.bind(window);

// The clock skew below replaces Date.now, which a page load would put back.
const realNow = Date.now;
afterEach(() => {
  Date.now = realNow;
});

// A negative check's stand-in for a sleep (#1378): one round trip through the
// route handlers after the click. Nothing guarantees an earlier request is
// delivered before the sentinel, so this only catches a stray request the app
// sends inside the click task itself, which is where every real path sends
// it. A request scheduled later (say 200 ms on) would pass unnoticed.
async function requestsDelivered(page: Page) {
  await page.route('**/__sentinel', (route: Route) =>
    route.fulfill({ status: 204 }),
  );
  await page.evaluate(() => fetch('/__sentinel'));
}

interface MockPR {
  forge: Forge;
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
  updateRequest?: {
    phase: string;
    requestedAt: string;
    expiresAt: string;
  };
  botRequest?: {
    bot: string;
    action: string;
    phase: string;
    requestedAt: string;
    expiresAt: string;
  };
}

// What the server puts on a pull request once a bot was asked (#808).
function botRequestFor(bot: string, phase: string) {
  return {
    bot,
    action: 'rebase',
    phase,
    requestedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
  };
}

// What the server puts on a pull request once an Update branch was
// accepted and the branch is still behind (#982).
function withUpdateRequest(pr: MockPR): MockPR {
  return {
    ...pr,
    updateRequest: {
      phase: 'queued',
      requestedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    },
  };
}

function makePR(overrides: Partial<MockPR> = {}): MockPR {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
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
    behind: false,
    ...overrides,
  };
}

function snapshot(pr: MockPR) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth(pr.forge)],
    pullRequests: [pr],
    issues: [],
  });
}

function mockDashboard(page: Page, pr: MockPR) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(pr)),
    }),
  );
}

const COUNTDOWN = /next refresh in (\d+)s/i;

// A failure still reads as a line under the row; a wait is the chip.
const inline = (page: Page) =>
  page.locator('#pr-rows .row').first().locator('.row-feedback');
const chip = (page: Page) =>
  page.locator('#pr-rows .row').first().locator('.wait-chip');

async function countdownSeconds(page: Page): Promise<number> {
  const text =
    (await chip(page).locator('.feedback-countdown').textContent()) ?? '';
  const seconds = COUNTDOWN.exec(text)?.[1];
  expect(seconds, `no countdown on the row: ${text}`).toBeDefined();
  return Number(seconds);
}

interface Scenario {
  name: string;
  pr: MockPR;
  endpoint: string;
  inDialog: boolean;
  // The action sits in the dialog's ⋯ menu, not its footer (#7282).
  inMenu: boolean;
  button: string;
  // What the disabled button reads once clicked: a bot rebase says what
  // was requested (#707). Update branch has none: the row draws the chip
  // alone, with no locked button beside it (#4532).
  queuedLabel: string | null;
  // The chip's label.
  waiting: string;
  // Only Update branch waits on the dashboard's own next refresh; a bot
  // rebase waits on the bot (#707).
  awaitsRefresh: boolean;
  // The toast sentence, without the reference the toast shows itself.
  toast: string;
  // What the live region says, once.
  announced: string;
  failure: string;
  // Update branch runs every test below. The bot scenarios run only the
  // button label, the endpoint and the failure: the rest is the same code
  // path with different strings (#1380).
  full: boolean;
}

const scenarios: Scenario[] = [
  {
    name: 'Update branch',
    pr: makePR({ behind: true }),
    endpoint: '**/api/v1/pull-requests/update-branch',
    inDialog: false,
    inMenu: false,
    button: 'Update branch',
    queuedLabel: null,
    awaitsRefresh: true,
    waiting: 'Updating branch',
    toast: 'Branch update requested.',
    announced: 'Branch update requested.',
    failure: "Couldn't update the branch: upstream broke",
    full: true,
  },
  {
    name: 'Dependabot rebase',
    pr: makePR({ author: 'dependabot' }),
    endpoint: '**/api/v1/pull-requests/bot-rebase',
    inDialog: true,
    inMenu: false,
    button: 'Dependabot: Rebase',
    queuedLabel: 'Rebase requested',
    awaitsRefresh: false,
    waiting: 'Rebase requested',
    toast: 'Dependabot rebase requested.',
    announced: 'Dependabot rebase requested.',
    failure: "Couldn't ask Dependabot to rebase: upstream broke",
    full: false,
  },
  {
    name: 'Renovate rebase',
    pr: makePR({ author: 'renovate[bot]' }),
    endpoint: '**/api/v1/pull-requests/bot-rebase',
    inDialog: true,
    inMenu: true,
    button: 'Renovate: Rebase',
    queuedLabel: 'Rebase requested',
    awaitsRefresh: false,
    waiting: 'Rebase requested',
    toast: 'Renovate rebase requested.',
    announced: 'Renovate rebase requested.',
    failure: "Couldn't ask Renovate to rebase: upstream broke",
    full: false,
  },
];

for (const s of scenarios) {
  test.describe(`queued state: ${s.name}`, () => {
    async function prepare(
      page: Page,
      endpointStatus = 204,
      fakeClock = false,
    ) {
      await mockDashboard(page, s.pr);
      let hits = 0;
      // How many of those responses the mock has sent, and how many force
      // refreshes it has answered: what a test waits on instead of a sleep.
      let responded = 0;
      let refreshed = 0;
      // Every snapshot after an accepted Update branch carries the server's
      // record of it, until the branch is no longer behind (#982).
      let accepted = false;
      const served = () =>
        accepted && s.awaitsRefresh ? withUpdateRequest(s.pr) : s.pr;
      await page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(snapshot(served())),
        }),
      );
      await page.route(s.endpoint, async (route: Route) => {
        hits += 1;
        if (endpointStatus === 204 || endpointStatus === 202) accepted = true;
        // Slow enough that the assertions below run while still in flight.
        await new Promise((resolve) => realSetTimeout(resolve, 300));
        if (endpointStatus === 204 || endpointStatus === 202) {
          await route.fulfill({ status: endpointStatus });
        } else {
          await route.fulfill({
            status: endpointStatus,
            contentType: 'application/json',
            body: JSON.stringify({
              error: 'github: PUT /x: upstream broke',
              message: 'upstream broke',
            }),
          });
        }
        responded += 1;
      });
      // The Update branch handler force-refreshes; keep the PR behind so
      // the queued state has to hold across that refresh.
      await page.route('**/api/v1/dashboard/refresh', async (route: Route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(snapshot(served())),
        });
        refreshed += 1;
      });
      // Installed before the reload so the page's timers run on the fake clock
      // and a test moves time with runFor instead of sleeping (#1378). The
      // mock's own 300 ms delay uses the real timer and isn't affected.
      if (fakeClock) await page.clock.install();
      // Bot pull requests are on the Bots page, not the main list (#1192).
      await page.goto(
        /^(dependabot|renovate)/.test(s.pr.author)
          ? '/bots.html'
          : '/pull-requests.html',
      );
      const rowEl = page.locator('#pr-rows .row').first();
      // A bot action is in the row's dialog: `row` is where to look for the
      // action's button, the dialog for those scenarios.
      const row = s.inDialog ? await openActionsDialog(rowEl) : rowEl;
      return {
        row,
        hits: () => hits,
        responded: () => responded,
        refreshed: () => refreshed,
      };
    }

    // The action's control: a footer button, or an item of the ⋯ menu.
    async function control(page: Page, row: Locator) {
      if (!s.inMenu) return row.getByRole('button', { name: s.button });
      await openMoreActions(page);
      return page.getByRole('menuitem', { name: s.button });
    }
    // What the queued button reads once pressed: in the menu for a bot rebase.
    async function queuedControl(page: Page, row: Locator, name: string) {
      if (!s.inMenu) return row.getByRole('button', { name });
      await openMoreActions(page);
      return page.getByRole('menuitem', { name });
    }
    async function press(page: Page, row: Locator) {
      if (s.inMenu) return chooseFromMenu(page, s.button);
      await row.getByRole('button', { name: s.button }).click();
    }

    // Waits until the mock has answered the request (and, for Update branch, the
    // force refresh that follows it), then for the page to draw what that
    // caused: two animation frames. Replaces a fixed sleep (#1378). Not for a
    // test that installs the fake clock, which fakes animation frames too.
    async function afterResponseLands(
      page: Page,
      mocks: { responded: () => number; refreshed: () => number },
    ) {
      await expect.poll(mocks.responded).toBe(1);
      if (s.awaitsRefresh)
        await expect.poll(mocks.refreshed).toBeGreaterThan(0);
      await settle(page);
    }

    test('the button gives way to the chip, or reads what was requested, right after the click, only one request is sent, and a dialog keeps focus inside it', async ({
      page,
    }) => {
      const mocks = await prepare(page);
      const { row, hits } = mocks;
      await press(page, row);

      if (s.queuedLabel === null) {
        await expect(chip(page).locator('.wait-chip-label')).toHaveText(
          s.waiting,
        );
        await expect(row.getByRole('button', { name: 'Queued…' })).toHaveCount(
          0,
        );
      } else {
        const queued = await queuedControl(page, row, s.queuedLabel);
        await expect(queued).toBeVisible();
        await expect(queued).toBeDisabled();
      }
      // A negative check: no second request follows. Wait until the answer
      // and the render it causes are in, then count.
      await afterResponseLands(page, mocks);
      expect(hits()).toBe(1);

      // #690: a bot action sits in the row's dialog. Once the request is
      // answered the board re-renders and the dialog stays open with focus
      // still inside it, not lost to the page. Only the bot scenarios have a
      // dialog here, and the full-only test below can't prove it for them.
      if (s.inDialog) {
        await afterResponseLands(page, mocks);
        await expect(row).toBeVisible();
        await expect(row.locator(':focus')).toHaveCount(1);
      }
    });

    if (s.full) {
      // #690: a native `disabled` button drops focus. The button is gone
      // from the row now, so focus moves to the chip that stands in for it,
      // and no dead aria-disabled stop is left behind (#4532).
      test('focus moves to the chip, no aria-disabled stop remains and axe passes', async ({
        page,
      }) => {
        const mocks = await prepare(page);
        const { row, hits } = mocks;
        const button = row.getByRole('button', { name: s.button });
        await button.focus();
        await button.press('Enter');

        const waitChip = () =>
          page.locator('#pr-rows .row').first().locator('.wait-chip');
        await expect(waitChip()).toBeFocused();
        await expect(
          page
            .locator('#pr-rows .row')
            .first()
            .locator('[aria-disabled="true"]'),
        ).toHaveCount(0);

        await expect.poll(hits).toBe(1);
        await afterResponseLands(page, mocks);
        await expect(waitChip()).toBeFocused();
        await requestsDelivered(page);
        await settle(page);
        expect(hits()).toBe(1);

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }

    // Update branch waits on the dashboard's own refresh, so its chip counts
    // down to it. A bot rebase waits on the bot, so its chip counts the age.
    test('the row says the action is waiting, with no banner', async ({
      page,
    }) => {
      const { row } = await prepare(page);
      await press(page, row);

      await expect(chip(page).locator('.wait-chip-label')).toHaveText(
        s.waiting,
      );
      if (s.awaitsRefresh) await expect(chip(page)).toContainText(COUNTDOWN);
      else
        await expect(chip(page).locator('.feedback-countdown')).toHaveCount(0);
      await expect(page.locator('.error-banner')).toHaveCount(0);
      await expect(page.locator('#error-banner')).toHaveCount(0);
      await expect(inline(page)).toHaveCount(0);
    });

    if (s.full) {
      test('the countdown runs down to the real next poll', async ({
        page,
      }) => {
        const { row } = await prepare(page, 204, true);
        await press(page, row);
        await expect(chip(page)).toContainText(COUNTDOWN);

        // Derived from the 30s poll cadence, never a hard-coded number.
        const first = await countdownSeconds(page);
        expect(first).toBeGreaterThan(0);
        expect(first).toBeLessThanOrEqual(30);
        // Far enough from the poll that none fires while the clock runs below.
        expect(first).toBeGreaterThan(5);
        await page.clock.runFor(2500);
        // The clock moved 2.5 s. The text only changes on the one-second tick, so
        // it fell by one to four seconds depending on where the tick fell: down,
        // and not by more than the clock moved.
        const fell = first - (await countdownSeconds(page));
        expect(fell).toBeGreaterThanOrEqual(1);
        expect(fell).toBeLessThanOrEqual(4);
      });

      test('a toast confirms the request and the row shows it queued', async ({
        page,
      }) => {
        const { row } = await prepare(page);
        await press(page, row);

        const toast = page.locator('#feedback-toasts .feedback-toast').first();
        await expect(toast).toContainText('alrayyes/forge-dashboard#42');
        await expect(toast).toContainText(s.toast);
        await expect(chip(page).locator('.wait-chip-label')).toHaveText(
          s.waiting,
        );
      });

      test('the countdown is outside the live region, so it does not chatter', async ({
        page,
      }) => {
        const { row } = await prepare(page, 204, true);
        await press(page, row);

        const ticking = chip(page).locator('.feedback-countdown');
        await expect(ticking).toHaveAttribute('aria-hidden', 'true');
        // The announced text is stable: said once, no digits that change
        // each second.
        const live = page.locator('#feedback-live');
        await expect(live).toHaveText(
          `alrayyes/forge-dashboard#42: ${s.announced}`,
        );
        await page.clock.runFor(2200);
        await expect(live).toHaveText(
          `alrayyes/forge-dashboard#42: ${s.announced}`,
        );
        await expect(live).not.toContainText(/\d+s/);
        await expect(live.locator('.feedback-countdown')).toHaveCount(0);
        await expect(live.locator('.feedback-requested')).toHaveCount(0);
      });

      test('the queued state survives the re-render that follows the request completing', async ({
        page,
      }) => {
        const mocks = await prepare(page);
        const { row, hits } = mocks;
        await press(page, row);
        // The mock holds the response for 300ms; the handler re-renders the
        // board (and Update branch force-refreshes) once it lands.
        await expect.poll(hits).toBe(1);
        await afterResponseLands(page, mocks);

        const fresh = page.locator('#pr-rows .row').first();
        await expect(
          fresh.getByRole('button', { name: 'Queued…' }),
        ).toHaveCount(0);
        await expect(chip(page).locator('.wait-chip-label')).toHaveText(
          s.waiting,
        );
      });

      // #706: the banner used to vanish about a second after the click,
      // because any snapshot (the live stream pushes one constantly)
      // cleared a queued bot rebase. It has to hold until a snapshot that
      // actually reflects the action lands.
      test('the chip survives well past a second and an unrelated stream push', async ({
        page,
      }) => {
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
        const { row } = await prepare(page, 204, true);
        await press(page, row);
        const line = chip(page).locator('.wait-chip-label');
        await expect(line).toHaveText(s.waiting);

        await page.clock.runFor(3200);
        await expect(line).toHaveText(s.waiting);

        // A snapshot that doesn't change this pull request's state. A bot
        // request is still on the pull request, as the server keeps it.
        const same = withUpdateRequest(s.pr);
        await page.evaluate(
          (data) => {
            const w = window as unknown as { __streams: EventSource[] };
            for (const stream of w.__streams)
              stream.onmessage?.(new MessageEvent('message', { data }));
          },
          JSON.stringify(snapshot(same)),
        );
        await page.clock.runFor(1500);
        await expect(line).toHaveText(s.waiting);
        await expect(
          page.locator('#feedback-toasts .feedback-toast'),
        ).toHaveCount(1);
        const fresh = page.locator('#pr-rows .row').first();
        await expect(
          fresh.getByRole('button', { name: 'Queued…' }),
        ).toHaveCount(0);
      });

      test('the row says Refreshing… rather than vanishing when the countdown hits zero', async ({
        page,
      }) => {
        await page.addInitScript(() => {
          const w = window as unknown as { __skew: number };
          w.__skew = 0;
          const real = Date.now.bind(Date);
          Date.now = () => real() + w.__skew;
        });
        const { row } = await prepare(page);
        await press(page, row);
        const line = chip(page);
        await expect(line).toContainText(COUNTDOWN);

        await page.evaluate(() => {
          (window as unknown as { __skew: number }).__skew = 60_000;
        });
        await expect(line).toContainText('Refreshing…');
        await expect(line).toContainText(s.waiting);
        await expect(line).not.toContainText(COUNTDOWN);
      });
    }

    test('a failure re-enables the button, fails the row line and raises an error toast', async ({
      page,
    }) => {
      const { row } = await prepare(page, 502);
      await press(page, row);
      // The request shows as pending before the failure lands: a locked
      // button, or for Update branch on a row, the chip alone (#4532).
      if (s.queuedLabel !== null)
        await expect(
          await queuedControl(page, row, s.queuedLabel),
        ).toBeVisible();
      else await expect(chip(page)).toBeVisible();

      const toast = page.locator('#feedback-toasts .feedback-toast').first();
      await expect(toast).toContainText(s.failure);
      await expect(toast).toContainText('alrayyes/forge-dashboard#42');
      const line = inline(page);
      await expect(line).toContainText('Failed');
      await expect(line).toContainText('upstream broke');
      await expect(chip(page)).toHaveCount(0);
      await expect(page.locator('#error-banner')).toHaveCount(0);
      await expect(page.locator('.error-banner')).toHaveCount(0);
      await expect(
        row.getByRole('button', { name: s.queuedLabel ?? 'Queued…' }),
      ).toHaveCount(0);
      await expect(await control(page, row)).toBeEnabled();
    });
  });
}

test.describe('queued state: bot rebases move on once a snapshot shows pickup', () => {
  test('a Renovate rebase stays queued after the request succeeds, then moves to Rebasing once a snapshot shows it landed', async ({
    page,
  }) => {
    const pr = makePR({ author: 'renovate[bot]', behind: true });
    await mockDashboard(page, pr);
    let rebased = 0;
    let refreshes = 0;
    await page.route(
      '**/api/v1/pull-requests/bot-rebase',
      async (route: Route) => {
        await route.fulfill({ status: 204 });
        rebased += 1;
      },
    );
    await page.route('**/api/v1/dashboard/refresh', (route: Route) => {
      refreshes += 1;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        // The refresh that follows shows the server saw the rebase land.
        body: JSON.stringify(
          snapshot({
            ...pr,
            behind: false,
            botRequest: botRequestFor('renovate', 'rebasing'),
          }),
        ),
      });
    });
    // Bot pull requests are on the Bots page, not the main list (#1192).
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    await viaActionsDialog(row, () => chooseFromMenu(page, 'Renovate: Rebase'));

    // The request is done, but nothing has refreshed yet. A negative check:
    // wait for the answer, for any stray refresh to reach the mock, and for
    // the render, then look.
    await expect.poll(() => rebased).toBe(1);
    await requestsDelivered(page);
    await settle(page);
    expect(refreshes).toBe(0);
    await expect(row.locator('.wait-chip-label')).toHaveText(
      'Rebase requested',
    );
    const queued = await openActionsDialog(row);
    await openMoreActions(page);
    await expect(
      queued.getByRole('menuitem', { name: 'Rebase requested' }),
    ).toBeDisabled();
    await closeActionsDialog(queued);

    await page.click('#force-refresh-button');

    // Picked up (#707): the chip says Rebasing until CI restarts rather
    // than going quiet. The chip is covered by bot-rebase-pickup.component.ts;
    // what matters here is that the request is no longer "waiting for the
    // bot".
    await expect(row.locator('.wait-chip-label')).toHaveText('Rebasing');
  });

  // #711, #808: a bot that never acts must not pin the button disabled for
  // good. The server decides when to give up; the page shows it.
  test('a bot rebase the server expired shows an error toast and frees the button', async ({
    page,
  }) => {
    const pr = makePR({ author: 'renovate[bot]', behind: true });
    await mockDashboard(page, pr);
    await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) =>
      route.fulfill({ status: 204 }),
    );
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        // Still behind: the bot did nothing, and the server gave up.
        body: JSON.stringify(
          snapshot({ ...pr, botRequest: botRequestFor('renovate', 'expired') }),
        ),
      }),
    );
    // Bot pull requests are on the Bots page, not the main list (#1192).
    await page.goto('/bots.html');

    const row = page.locator('#pr-rows .row').first();
    await viaActionsDialog(row, () => chooseFromMenu(page, 'Renovate: Rebase'));
    await expect(row.locator('.wait-chip-label')).toHaveText(
      'Rebase requested',
    );

    await page.click('#force-refresh-button');

    const line = page.locator('#pr-rows .row').first().locator('.row-feedback');
    await expect(line).toContainText('Timed out');
    await expect(
      page.locator('#feedback-toasts .feedback-toast[data-kind="error"]'),
    ).toContainText("Renovate hasn't acted");
    await dismissToasts(page);
    await expect(line.getByRole('button', { name: 'Retry' })).toBeVisible();
    const freed = await openActionsDialog(
      page.locator('#pr-rows .row').first(),
    );
    await openMoreActions(page);
    await expect(
      freed.getByRole('menuitem', { name: 'Renovate: Rebase' }),
    ).toBeEnabled();
  });
});
