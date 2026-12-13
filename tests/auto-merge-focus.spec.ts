import { expect, type Locator, type Page, type Route } from '@playwright/test';
import {
  actionsFooter,
  autoMergeSwitch,
  openActionsDialog,
} from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { countFields, navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// #3279: Disarm, Cancel auto-merge and Enable auto-merge kept a native
// `disabled` while their request ran, which drops keyboard focus to BODY. Each
// stays focusable (aria-disabled) and focus lands somewhere sensible after.
// Focus is sampled at four points: f0 before the press, f1 while the request
// is pending, f2 at the reply, f3 once the board settled.

const now = new Date().toISOString();

const ARMED = {
  autoMergeEnabled: true,
  ci: 'pending',
  mergeStatus: 'blocked',
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for checks to finish.',
  },
  allowedActions: [
    { action: 'merge' },
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
};

const IDLE = {
  autoMergeEnabled: false,
  allowedActions: [
    { action: 'merge', primary: true },
    { action: 'close' },
    { action: 'auto_merge' },
  ],
};

function makePR(overrides: Record<string, unknown>) {
  return {
    forge: 'forgejo',
    repo: 'alrayyes/dotfiles',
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
    ...overrides,
  };
}

type Sample = { tag: string; text: string; id: string; inDialog: boolean };

const sample = (page: Page): Promise<Sample> =>
  page.evaluate(() => {
    const a = document.activeElement;
    return {
      tag: a?.tagName ?? '',
      text: (a?.textContent ?? '').trim(),
      id: a?.id ?? '',
      inDialog: a?.closest('dialog') != null,
    };
  });

type Scenario = {
  name: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  endpoint: string;
  label: RegExp;
  pending: RegExp;
  inDialog: boolean;
};

const scenarios: Scenario[] = [
  {
    name: 'row Cancel auto-merge',
    before: ARMED,
    after: IDLE,
    endpoint: '/api/v1/pull-requests/auto-merge/cancel',
    // The row's toggle is named Auto-merge, on or off (#5886); its text starts
    // with the check while it is on.
    label: /^Auto-merge$/,
    pending: /^Cancelling…$/,
    inDialog: false,
  },
  {
    name: 'dialog Cancel auto-merge',
    before: ARMED,
    after: IDLE,
    endpoint: '/api/v1/pull-requests/auto-merge/cancel',
    label: /^Auto-merge$/,
    pending: /^Cancelling…$/,
    inDialog: true,
  },
  {
    name: 'dialog Enable auto-merge',
    before: IDLE,
    after: ARMED,
    endpoint: '/api/v1/pull-requests/auto-merge',
    label: /^Auto-merge$/,
    pending: /^Enabling…$/,
    inDialog: true,
  },
];

for (const sc of scenarios) {
  for (const status of [204, 429]) {
    test(`${sc.name} keeps focus while the request runs, reply ${status}`, async ({
      page,
    }) => {
      let current = makePR(sc.before);
      const posted: unknown[] = [];
      let replied = false;
      let release: () => void = () => {};
      const gate = new Promise<void>((r) => {
        release = r;
      });
      await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
      for (const glob of [
        '**/api/v1/dashboard*',
        '**/api/v1/dashboard/refresh*',
      ])
        await page.route(glob, (route: Route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(
              dashboardBody({
                generatedAt: new Date().toISOString(),
                forges: [forgeHealth('forgejo')],
                pullRequests: [current],
                issues: [],
                openIssueCount: 0,
                ...countFields(navCountsFor([current], 0)),
              }),
            ),
          }),
        );
      await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            pullRequestDetailsBody({
              description: {
                text: 'The description.',
                format: 'markdown',
                truncated: false,
                edited: false,
                reactions: {
                  thumbsUp: { count: 0, logins: [] },
                  thumbsDown: { count: 0, logins: [] },
                },
              },
              comments: [],
              commentCount: 0,
              commentsTruncated: false,
              releaseNotes: null,
            }),
          ),
        }),
      );
      await page.route(`**${sc.endpoint}`, async (route: Route) => {
        posted.push(route.request().postDataJSON());
        await gate;
        replied = true;
        if (status === 204) {
          current = makePR(sc.after);
          return route.fulfill({ status: 204 });
        }
        return route.fulfill({
          status: 429,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'rate limit exceeded',
            code: 'rate_limited',
            message: "The forge's API rate limit is reached. Try again later.",
          }),
        });
      });
      await page.goto('/pull-requests.html');
      const row = page.locator('#pr-rows .row').first();
      await expect(row).toBeVisible();

      const scope: Locator = row;
      if (sc.inDialog) {
        await openActionsDialog(row);
      }
      const button = sc.inDialog
        ? autoMergeSwitch(page)
        : scope.locator('button').filter({ hasText: sc.label });
      await button.focus();
      const f0 = await sample(page);

      await page.keyboard.press('Enter');
      await expect.poll(() => posted.length).toBe(1);
      const f1 = await sample(page);
      expect(f1.tag, JSON.stringify({ f0, f1 })).not.toBe('BODY');
      // A second Enter while the first runs sends nothing. On the row the
      // switch itself says it is busy, with no chip beside it, and keeps the
      // focus (#4971, #6508).
      if (sc.name === 'row Cancel auto-merge') {
        await expect(button).toHaveAttribute('aria-busy', 'true');
        await expect(row.locator('.wait-chip')).toHaveCount(0);
        await expect(button).toBeFocused();
      }
      await page.keyboard.press('Enter');

      // From the reply on, every focus change is written down, so a control
      // focused for a few milliseconds still shows (#4729).
      await page.evaluate(() => {
        const w = window as unknown as { __focused: string[] };
        w.__focused = [];
        document.addEventListener('focusin', (e) => {
          const t = e.target as HTMLElement;
          w.__focused.push(
            `${t.closest('.wait-chip') ? 'chip' : 'other'}:${t.id || t.textContent?.trim()}`,
          );
        });
      });
      release();
      // f2 is taken once the route has answered, not at a fixed delay.
      await expect.poll(() => replied).toBe(true);
      const f2 = await sample(page);
      if (sc.inDialog) {
        // The dialog's switch (#6183) stays where it is: busy while the
        // request runs, then on its new side, or back where it was.
        expect(f1.text).toContain('Auto-merge');
        await expect(button).not.toHaveAttribute('aria-busy', 'true');
        await expect(button).toBeChecked({
          checked: (sc.before === ARMED) !== (status === 204),
        });
        await expect(button).toBeFocused();
        expect(posted).toHaveLength(1);
        return;
      }
      // Settled: the pending label is gone, and on a 204 so is the pressed
      // button, which the reply replaced or removed.
      await expect(
        scope.locator('button').filter({ hasText: sc.pending }),
      ).toHaveCount(0);
      if (status === 204) {
        await expect(
          scope.locator('button').filter({ hasText: sc.label }),
        ).toHaveCount(0);
        // While the request runs, a feedback chip stands in on the row and the
        // row's own chip, with its button, is detached, so the two counts above
        // hold before the reply is handled. When the reply lands the stale chip
        // comes back until the refreshed board replaces it. The row has no chip
        // of its own once that board is in, which is the settled state.
        await expect(row.locator('.wait-chip')).toHaveCount(0);
      } else
        await expect(
          scope.locator('button').filter({ hasText: sc.label }),
        ).toBeVisible();
      const f3 = await sample(page);
      const trace = JSON.stringify({ f0, f1, f2, f3 });

      expect(f0.text, trace).toMatch(sc.label);
      for (const s of [f0, f1, f2, f3]) expect(s.tag, trace).not.toBe('BODY');
      // The pressed control is gone or says it is running; either way focus
      // sits on something that says so.
      expect(f1.text, trace).toMatch(sc.label);
      expect(posted).toHaveLength(1);
      if (status === 204) {
        // A 204 never puts focus on the stale chip the reply re-attaches.
        const focused = await page.evaluate(
          () => (window as unknown as { __focused: string[] }).__focused,
        );
        expect(
          focused.filter((f) => f.startsWith('chip:')),
          trace,
        ).toEqual([]);
      }
      if (status === 429) {
        // A rate limit refusal gives the button back, with focus on it.
        expect(f3.text, trace).toMatch(sc.label);
      } else {
        // AC2: the row's title button, never BODY.
        expect(f3.id, trace).toMatch(/^details-trigger-/);
      }
    });
  }
}

// The merge and close confirm buttons: pending is aria-disabled, which a press
// still reaches, so the confirm handler ignores it. Enter, Enter, Space sends
// one request, and focus is never on BODY.
for (const kind of ['merge', 'close'] as const) {
  test(`${kind} confirm sends one request for Enter, Enter, Space and keeps focus`, async ({
    page,
  }) => {
    await page.clock.install({ time: new Date() });
    const current = makePR(IDLE);
    const posted: unknown[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
    for (const glob of ['**/api/v1/dashboard*', '**/api/v1/dashboard/refresh*'])
      await page.route(glob, (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            dashboardBody({
              generatedAt: new Date().toISOString(),
              forges: [forgeHealth('forgejo')],
              pullRequests: [current],
              issues: [],
              openIssueCount: 0,
              ...countFields(navCountsFor([current], 0)),
            }),
          ),
        }),
      );
    await page.route(
      `**/api/v1/pull-requests/${kind}`,
      async (route: Route) => {
        posted.push(route.request().postDataJSON());
        await gate;
        return route.fulfill({ status: 204 });
      },
    );
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    await expect(row).toBeVisible();

    let scope: Locator = row;
    let arm: Locator;
    let confirmName: string;
    if (kind === 'merge') {
      arm = row.getByRole('button', { name: 'Merge', exact: true });
      confirmName = 'Confirm merge?';
    } else {
      scope = actionsFooter(await openActionsDialog(row));
      arm = scope.getByRole('button', {
        name: 'Close pull request',
        exact: true,
      });
      confirmName = 'Confirm close pull request?';
    }
    await arm.click();
    const confirm = scope.getByRole('button', { name: confirmName });
    await expect(confirm).toBeVisible();
    // Past the 400ms double-click guard, on the page's own clock.
    await page.clock.fastForward(500);
    await confirm.focus();
    const f0 = await sample(page);

    await page.keyboard.press('Enter');
    await expect.poll(() => posted.length).toBe(1);
    const f1 = await sample(page);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    // The label changes while it runs, so find the same button by its class.
    const pending = scope.locator('button.row-action.confirm');
    await expect(pending).toHaveAttribute('aria-disabled', 'true');
    await expect(pending).not.toHaveAttribute('disabled', /.*/);

    release();
    await expect(pending).toHaveCount(0);
    const f3 = await sample(page);
    const trace = JSON.stringify({ f0, f1, f3 });
    expect(posted, trace).toHaveLength(1);
    for (const s of [f0, f1, f3]) expect(s.tag, trace).not.toBe('BODY');
  });
}

// #4735: an earlier finished action on the row must not make a later failed
// Cancel read as a success. Focus goes back to the restored button.
test('a failed Cancel after an earlier finished one returns focus to its button', async ({
  page,
}) => {
  const current = makePR(ARMED);
  const replies = [429];
  let answerRefresh = () => {};
  const refreshHeld = new Promise<void>((resolve) => {
    answerRefresh = resolve;
  });
  const snapshot = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('forgejo')],
          pullRequests: [current],
          issues: [],
          openIssueCount: 0,
          ...countFields(navCountsFor([current], 0)),
        }),
      ),
    });
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', snapshot);
  // The one forced re-read here is the close's, held until the test lets go.
  await page.route('**/api/v1/dashboard/refresh*', async (route: Route) => {
    await refreshHeld;
    await snapshot(route);
  });
  await page.route(
    '**/api/v1/pull-requests/auto-merge/cancel',
    (route: Route) => {
      replies.shift();
      return route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'rate limit exceeded',
          code: 'rate_limited',
          message: "The forge's API rate limit is reached. Try again later.",
        }),
      });
    },
  );
  await page.goto('/pull-requests.html');
  const row = page.locator('#pr-rows .row').first();
  await expect(row).toBeVisible();
  const cancel = row.getByRole('switch', {
    name: 'Auto-merge',
    exact: true,
    checked: true,
  });

  // An earlier close on the row finished and left a done entry behind.
  await page.route('**/api/v1/pull-requests/close', (route: Route) =>
    route.fulfill({ status: 204 }),
  );
  const footer = actionsFooter(await openActionsDialog(row));
  await footer
    .getByRole('button', { name: 'Close pull request', exact: true })
    .click();
  const confirm = footer.getByRole('button', {
    name: 'Confirm close pull request?',
  });
  await expect(confirm).toBeVisible();
  await page.waitForTimeout(500);
  await confirm.click();
  // The 204 takes the row off the board at once, and the re-read after it
  // brings it back, since this snapshot still lists it. Both have to be over
  // before the test focuses the row's button: either one draws the row anew,
  // and a row that leaves takes the focus with it.
  await expect(page.locator('#pr-rows .row')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The closing dialog finds its row gone and hands focus to the list.
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.locator('#pr-rows')).toBeFocused();
  answerRefresh();
  await expect(cancel).toBeVisible();

  // Second Cancel fails: focus belongs on the restored button.
  await cancel.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => replies.length).toBe(0);
  await expect(cancel).toBeVisible();
  await expect(cancel).toBeFocused();
});

// #6428: the page used to wait for its forced re-read of the whole board
// before it showed what the server had already accepted. It makes none now
// (#6464); the route stays held, so only the answer can move the dialog and row.
const directions = [
  {
    name: 'cancel',
    before: ARMED,
    endpoint: '/api/v1/pull-requests/auto-merge/cancel',
    checked: true,
    pressed: 0,
  },
  {
    name: 'enable',
    before: IDLE,
    endpoint: '/api/v1/pull-requests/auto-merge',
    checked: false,
    pressed: 1,
  },
];

for (const d of directions) {
  test(`dialog and row follow the ${d.name} answer while the re-read is slow`, async ({
    page,
  }) => {
    const pr = makePR(d.before);
    const body = JSON.stringify(
      dashboardBody({
        generatedAt: now,
        forges: [forgeHealth('forgejo')],
        pullRequests: [pr],
        issues: [],
        openIssueCount: 0,
        ...countFields(navCountsFor([pr], 0)),
      }),
    );
    let answer: () => void = () => {};
    const answered = new Promise<void>((r) => {
      answer = r;
    });
    let reread: () => void = () => {};
    const held = new Promise<void>((r) => {
      reread = r;
    });
    await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body }),
    );
    // The re-read comes back with the snapshot from before the click, as one
    // answered inside the server's refresh cooldown does.
    let rereads = 0;
    await page.route('**/api/v1/dashboard/refresh*', async (route: Route) => {
      rereads++;
      await held;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body,
      });
    });
    await page.route(`**${d.endpoint}`, async (route: Route) => {
      await answered;
      await route.fulfill({ status: 204 });
    });
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    const dialog = await openActionsDialog(row);
    const control = autoMergeSwitch(page);

    await control.click();
    await expect(control).toHaveAttribute('aria-busy', 'true');
    answer();

    await expect(control).toBeChecked({ checked: !d.checked });
    await expect(control).not.toHaveAttribute('aria-busy', 'true');
    if (d.name === 'cancel')
      await expect(dialog.locator('.details-auto-merge')).toHaveCount(0);
    const toggle = row.locator('.row-action-enable[aria-checked="true"]');
    await expect(toggle).toHaveCount(d.pressed);

    // Nothing asks for a re-read after the answer (#6464), so the held one is
    // never waited for; if one comes it still cannot undo the answer.
    reread();
    expect(rereads).toBe(0);
    await expect(control).toBeChecked({ checked: !d.checked });
    await expect(toggle).toHaveCount(d.pressed);
  });
}

test('a refused cancel leaves the dialog and the row on', async ({ page }) => {
  const pr = makePR(ARMED);
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: now,
          forges: [forgeHealth('forgejo')],
          pullRequests: [pr],
          issues: [],
          openIssueCount: 0,
          ...countFields(navCountsFor([pr], 0)),
        }),
      ),
    }),
  );
  await page.route('**/api/v1/pull-requests/auto-merge/cancel', (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'could not cancel auto-merge' }),
    }),
  );
  await page.goto('/pull-requests.html');
  const row = page.locator('#pr-rows .row').first();
  const dialog = await openActionsDialog(row);
  const cancel = autoMergeSwitch(page);
  await cancel.click();
  await expect(dialog).toContainText("Couldn't cancel auto-merge");
  await expect(cancel).toBeChecked();
  await expect(dialog.locator('.details-auto-merge')).toHaveCount(1);
  await expect(
    row.locator('.row-action-enable[aria-checked="true"]'),
  ).toHaveCount(1);
});
