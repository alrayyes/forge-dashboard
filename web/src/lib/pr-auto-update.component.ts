import { afterEach } from 'vitest';
import {
  allowedActionsFixture,
  outputFor,
  type StandInPR,
} from '../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../tests/dashboard-body-helper';
import capabilities from '../../../tests/generated/forge-capabilities.json';
import {
  AxeBuilder,
  expect,
  openActionsDialog,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// A pull request's own choice about the dashboard updating its branch for it:
// the switch in the details dialog, the reason when it can't apply, and the
// row's marker. The server decides and stores the state (the Go tests prove
// the rules); this proves the page shows what it is given and sends the
// change. Moved whole from tests/pr-auto-update.spec.ts (#5931): the page only
// reads and writes what a stand-in server answers. A string given to
// getByText matches part of the text, as it did in Playwright.

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = (forge: keyof typeof capabilities.forges) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

class NoStream {
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

afterEach(() => document.documentElement.removeAttribute('data-theme'));

type AutoUpdate = {
  enabled: boolean;
  source: 'repo' | 'pullRequest';
  unavailable: { code: string; reason: string } | null;
};

const FOLLOWS_REPO_ON: AutoUpdate = {
  enabled: true,
  source: 'repo',
  unavailable: null,
};

function makePR(
  autoUpdate: AutoUpdate,
  overrides: Record<string, unknown> = {},
) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'A pull request',
    url: 'https://example.com/42',
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    autoUpdate,
    ...overrides,
  };
}

// What the server adds to a pull request, looked up in its own generated table,
// for whatever the mock leaves out. The e2e fixtures did the same to every
// mocked snapshot.
function answered(pr: Record<string, unknown>) {
  const raw = pr as unknown as StandInPR;
  const answer = () => outputFor(allowedActionsFixture, raw);
  return {
    allowedActions: structuredClone(answer().allowedActions),
    status: structuredClone(answer().status),
    kind: answer().kind,
    ...pr,
    outOfDate: outputFor(allowedActionsFixture, {
      forge: 'github',
      behind: raw.behind,
      empty: raw.empty,
    }).outOfDate,
  };
}

// The body of the read and of the refresh.
const snapshotBody = (pr: Record<string, unknown>, generatedAt?: string) =>
  JSON.stringify(
    dashboardBody({
      generatedAt: generatedAt ?? new Date().toISOString(),
      forges: [forgeHealth('github')],
      pullRequests: [answered(pr)],
      issues: [],
      readIntervalSeconds: 30,
    }),
  );

// Serves one pull request whose state the spec changes, the way the server
// would after a write, and records what the page posted.
async function serve(
  page: Page,
  state: {
    pr: Record<string, unknown>;
    posts: Record<string, unknown>[];
    respond?: (body: Record<string, unknown>) => AutoUpdate | null;
    // Holds the answer to the post with this index, to race a second click.
    delay?: (index: number) => Promise<void> | undefined;
    // Holds the answer to the refresh with this index. The answer is the
    // state when the refresh arrived, as a slow server would give it.
    refreshDelay?: (index: number) => Promise<void> | undefined;
    // A stamp for the answer to the refresh with this index. A stale answer
    // that is stamped newer gets past the page's older-snapshot guard, so only
    // the page's own ordering of reads against writes can stop it.
    refreshStamp?: (index: number) => string | undefined;
    refreshes?: number;
  },
) {
  // No live stream: the page draws what the read answered.
  window.EventSource = NoStream as unknown as typeof EventSource;
  // The read and the refresh the page asks for after a change both get the
  // current state.
  const snapshot = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: snapshotBody(state.pr),
    });
  await page.route('**/api/v1/dashboard*', snapshot);
  await page.route('**/api/v1/dashboard/refresh*', async (route) => {
    const index = state.refreshes ?? 0;
    state.refreshes = index + 1;
    const body = snapshotBody(state.pr, state.refreshStamp?.(index));
    await state.refreshDelay?.(index);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body,
    });
  });
  await page.route('**/api/v1/pull-requests/auto-update', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    const index = state.posts.length;
    state.posts.push(body);
    await state.delay?.(index);
    const next = state.respond?.(body);
    if (next === null)
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: '{"error":"could not save"}',
      });
    if (next) state.pr = { ...state.pr, autoUpdate: next };
    return route.fulfill({ status: 204 });
  });
}

const row = (page: Page) => page.locator('#pr-rows .row').first();
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

test.describe('A pull request can have its own automatic branch update', () => {
  test('the switch shows the effective value and where it comes from', async ({
    page,
  }) => {
    await serve(page, { pr: makePR(FOLLOWS_REPO_ON), posts: [] });
    await page.goto('/pull-requests.html');

    const dialog = await openActionsDialog(row(page));
    const box = dialog.getByRole('switch', {
      name: 'Auto-update',
    });

    await expect(box).toBeChecked();
    await expect(
      dialog.getByText("Follows the repo's setting.", { exact: false }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', {
        name: "Use the repo's setting",
        exact: false,
      }),
    ).toHaveCount(0);
  });

  test('unticking saves at once, keeps focus, and offers the way back to the repo', async ({
    page,
  }) => {
    const state = {
      pr: makePR(FOLLOWS_REPO_ON),
      posts: [] as Record<string, unknown>[],
      respond: (body: Record<string, unknown>): AutoUpdate => ({
        enabled: body.enabled === null ? true : (body.enabled as boolean),
        source: body.enabled === null ? 'repo' : 'pullRequest',
        unavailable: null,
      }),
    };
    await serve(page, state);
    await page.goto('/pull-requests.html');
    const dialog = await openActionsDialog(row(page));
    const box = dialog.getByRole('switch', {
      name: 'Auto-update',
    });

    await box.uncheck();

    await expect(box).not.toBeChecked();
    await expect(box).toBeFocused();
    await expect(
      dialog.getByText(
        'Set for this pull request. Changing it here applies to this pull request only.',
        { exact: false },
      ),
    ).toBeVisible();
    expect(state.posts).toEqual([
      {
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 42,
        enabled: false,
      },
    ]);

    await dialog
      .getByRole('button', { name: "Use the repo's setting" })
      .click();

    await expect(box).toBeChecked();
    await expect(
      dialog.getByText("Follows the repo's setting.", { exact: false }),
    ).toBeVisible();
    expect(state.posts[1]).toMatchObject({ enabled: null });
  });

  test('a choice of its own is marked on the row in words, and a followed one is not', async ({
    page,
  }) => {
    await serve(page, {
      pr: makePR({ enabled: false, source: 'pullRequest', unavailable: null }),
      posts: [],
    });
    await page.goto('/pull-requests.html');
    await expect(
      row(page).getByText('Auto-update off', { exact: false }),
    ).toBeVisible();

    await page.unroute('**/api/v1/dashboard*');
    await page.unroute('**/api/v1/dashboard/refresh*');
    await serve(page, { pr: makePR(FOLLOWS_REPO_ON), posts: [] });
    await page.goto('/pull-requests.html');
    await expect(row(page)).toBeVisible();
    await expect(row(page).getByText(/Auto-update (on|off)/)).toHaveCount(0);
  });

  test('where it cannot apply the box is aria-disabled with the reason, still focusable, and sends nothing', async ({
    page,
  }) => {
    const state = {
      pr: makePR(
        {
          enabled: false,
          source: 'repo',
          unavailable: {
            code: 'draft',
            reason:
              'A draft pull request is never updated automatically: its branch is still being worked on.',
          },
        },
        { draft: true },
      ),
      posts: [] as Record<string, unknown>[],
    };
    await serve(page, state);
    await page.goto('/pull-requests.html');
    const dialog = await openActionsDialog(row(page));
    const box = dialog.getByRole('switch', {
      name: 'Auto-update',
    });

    await expect(box).toHaveAttribute('aria-disabled', 'true');
    await expect(dialog.getByText(/never updated automatically/)).toBeVisible();
    await expect(box).toHaveAccessibleDescription(
      /never updated automatically/,
    );
    await box.focus();
    await expect(box).toBeFocused();
    await box.click({ force: true });

    await expect(box).not.toBeChecked();
    expect(state.posts).toEqual([]);
  });

  test('a refused change says so in the dialog and leaves the box as the server has it', async ({
    page,
  }) => {
    await serve(page, {
      pr: makePR(FOLLOWS_REPO_ON),
      posts: [],
      respond: () => null,
    });
    await page.goto('/pull-requests.html');
    const dialog = await openActionsDialog(row(page));
    const box = dialog.getByRole('switch', {
      name: 'Auto-update',
    });

    await box.click();

    const refusal =
      /Couldn't change automatic updates for alrayyes\/forge-dashboard#42/;
    // The visible line, and the live region that announces it to a screen
    // reader. Both carry the words, so each is scoped to its own element.
    await expect(
      dialog.locator('.row-feedback-text').filter({ hasText: refusal }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('status').filter({ hasText: refusal }),
    ).toBeAttached();
    await expect(box).toBeChecked();
  });

  test('while a change is saving the box is busy and shows the new value; two quick clicks end on the last one', async ({
    page,
  }) => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state = {
      pr: makePR(FOLLOWS_REPO_ON),
      posts: [] as Record<string, unknown>[],
      delay: (index: number) => (index === 0 ? held : undefined),
      respond: (body: Record<string, unknown>): AutoUpdate => ({
        enabled: body.enabled as boolean,
        source: 'pullRequest',
        unavailable: null,
      }),
    };
    await serve(page, state);
    await page.goto('/pull-requests.html');
    const dialog = await openActionsDialog(row(page));
    const box = dialog.getByRole('switch', {
      name: 'Auto-update',
    });

    await box.click();
    await expect(dialog.locator('.auto-update-option')).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(dialog.getByText('Saving…', { exact: false })).toBeVisible();
    await expect(box).not.toBeChecked();
    await box.check();
    release();

    await expect(dialog.locator('.auto-update-option')).not.toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(box).toBeChecked();
    expect(state.posts.map((p) => p.enabled)).toEqual([false, true]);
    expect(state.pr.autoUpdate).toMatchObject({ enabled: true });
  });

  test('the box settles once the write is saved, without waiting for a slow refresh', async ({
    page,
  }) => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state = {
      pr: makePR(FOLLOWS_REPO_ON),
      posts: [] as Record<string, unknown>[],
      refreshDelay: () => held,
      respond: (body: Record<string, unknown>): AutoUpdate => ({
        enabled: body.enabled as boolean,
        source: 'pullRequest',
        unavailable: null,
      }),
    };
    await serve(page, state);
    await page.goto('/pull-requests.html');
    const dialog = await openActionsDialog(row(page));
    const box = dialog.getByRole('switch', {
      name: 'Auto-update',
    });

    await box.uncheck();

    await expect(
      dialog.getByText(
        'Set for this pull request. Changing it here applies to this pull request only.',
        { exact: false },
      ),
    ).toBeVisible();
    await expect(dialog.getByText('Saving…', { exact: false })).toHaveCount(0);
    await expect(dialog.locator('.auto-update-option')).not.toHaveAttribute(
      'aria-busy',
      'true',
    );
    // The note is a live region, so "Saving…" and the settled line are heard.
    await expect(dialog.locator('.auto-update-note')).toHaveAttribute(
      'role',
      'status',
    );
    await expect(box).not.toBeChecked();
    release();
    await expect(box).not.toBeChecked();
  });

  test('a read that started before a write finished cannot put the old value back', async ({
    page,
  }) => {
    // Both refreshes are held, so the stale one answers first, before the
    // read that follows the second write could clear the remembered choice.
    const releases: (() => void)[] = [];
    const holds = [0, 1].map(
      (i) =>
        new Promise<void>((resolve) => {
          releases[i] = resolve;
        }),
    );
    const state = {
      pr: makePR(FOLLOWS_REPO_ON),
      posts: [] as Record<string, unknown>[],
      // The first refresh answers late, with the state after the first write.
      refreshDelay: (index: number) => holds[index],
      refreshStamp: (index: number) =>
        index === 0
          ? new Date(Date.now() + 3_600_000).toISOString()
          : undefined,
      respond: (body: Record<string, unknown>): AutoUpdate => ({
        enabled: body.enabled as boolean,
        source: 'pullRequest',
        unavailable: null,
      }),
    };
    await serve(page, state);
    await page.goto('/pull-requests.html');
    const dialog = await openActionsDialog(row(page));
    const box = dialog.getByRole('switch', {
      name: 'Auto-update',
    });

    await box.uncheck();
    await expect(
      dialog.getByText(
        'Set for this pull request. Changing it here applies to this pull request only.',
        { exact: false },
      ),
    ).toBeVisible();
    await box.check();
    await expect.poll(() => state.posts.length).toBe(2);
    await expect(dialog.getByText('Saving…', { exact: false })).toHaveCount(0);
    const stale = page.waitForResponse(
      (res) => res.url().includes('/api/v1/dashboard/refresh') && res.ok(),
    );
    releases[0]();
    await stale;
    // Two frames: the page has read and applied the answer by then.
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await expect(box).toBeChecked();
    await expect(row(page)).toContainText('Auto-update on');
    releases[1]();
  });

  test('using the repo setting also settles at once, without waiting for a slow refresh', async ({
    page,
  }) => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const OWN_OFF: AutoUpdate = {
      enabled: false,
      source: 'pullRequest',
      unavailable: null,
    };
    const state = {
      pr: makePR(OWN_OFF),
      posts: [] as Record<string, unknown>[],
      refreshDelay: () => held,
      respond: (): AutoUpdate => ({
        enabled: true,
        source: 'repo',
        unavailable: null,
      }),
    };
    await serve(page, state);
    await page.goto('/pull-requests.html');
    const dialog = await openActionsDialog(row(page));

    await dialog
      .getByRole('button', { name: "Use the repo's setting" })
      .click();

    await expect(
      dialog.getByText("Follows the repo's setting.", { exact: false }),
    ).toBeVisible();
    await expect(dialog.getByText('Saving…', { exact: false })).toHaveCount(0);
    release();
  });

  test('when a second post is refused the box shows what the server holds from the first', async ({
    page,
  }) => {
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const state = {
      pr: makePR(FOLLOWS_REPO_ON),
      posts: [] as Record<string, unknown>[],
      delay: (index: number) => (index === 0 ? held : undefined),
      respond: (body: Record<string, unknown>): AutoUpdate | null =>
        body.enabled === false
          ? { enabled: false, source: 'pullRequest', unavailable: null }
          : null,
    };
    await serve(page, state);
    await page.goto('/pull-requests.html');
    const dialog = await openActionsDialog(row(page));
    const box = dialog.getByRole('switch', {
      name: 'Auto-update',
    });

    await box.uncheck();
    await box.check();
    release();

    await expect(
      dialog
        .locator('.row-feedback-text')
        .filter({ hasText: /Couldn't change automatic updates/ }),
    ).toBeVisible();
    expect(state.posts.map((p) => p.enabled)).toEqual([false, true]);
    await expect(box).not.toBeChecked();
    await expect(
      dialog.getByText(
        'Set for this pull request. Changing it here applies to this pull request only.',
        { exact: false },
      ),
    ).toBeVisible();
  });

  test('a change refused twice in a row puts the box back each time', async ({
    page,
  }) => {
    await serve(page, {
      pr: makePR(FOLLOWS_REPO_ON),
      posts: [],
      respond: () => null,
    });
    await page.goto('/pull-requests.html');
    const dialog = await openActionsDialog(row(page));
    const box = dialog.getByRole('switch', {
      name: 'Auto-update',
    });

    for (let attempt = 0; attempt < 3; attempt++) {
      await box.click();
      await expect(
        dialog
          .locator('.row-feedback-text')
          .filter({ hasText: /Couldn't change automatic updates/ }),
      ).toBeVisible();
      await expect(box).toBeChecked();
      await expect(dialog.locator('.auto-update-option')).not.toHaveAttribute(
        'aria-busy',
        'true',
      );
    }
  });

  test(`has no axe-core violations with the box on, own choice and unavailable, light and dark at every width`, async ({
    page,
  }) => {
    for (const theme of ['light', 'dark']) {
      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 390, height: 800 },
      ]) {
        await test.step(`${theme} ${viewport.width}px`, async () => {
          // What app.html sets from the theme cookie before the app starts.
          document.documentElement.setAttribute('data-theme', theme);

          await page.setViewportSize(viewport);

          await page.emulateMedia({ reducedMotion: 'reduce' });

          const states: AutoUpdate[] = [
            FOLLOWS_REPO_ON,
            { enabled: false, source: 'pullRequest', unavailable: null },
            {
              enabled: false,
              source: 'repo',
              unavailable: {
                code: 'draft',
                reason:
                  'A draft pull request is never updated automatically: its branch is still being worked on.',
              },
            },
          ];

          for (const autoUpdate of states) {
            await page.unroute('**/api/v1/dashboard*').catch(() => {});
            await page.unroute('**/api/v1/dashboard/refresh*').catch(() => {});
            await serve(page, { pr: makePR(autoUpdate), posts: [] });
            await page.goto('/pull-requests.html');
            const dialog = await openActionsDialog(row(page));
            await expect(
              dialog.getByRole('switch', {
                name: 'Auto-update',
              }),
            ).toBeVisible();
            expect(
              (await new AxeBuilder({ page }).withTags(TAGS).analyze())
                .violations,
            ).toEqual([]);
          }
        });
      }
    }
  });
});

// #7281: the two automatic settings are rows of one Automation card, and
// Auto-merge says where it stands inside its own row.
for (const width of [390, 1280]) {
  test(`the Automation card holds Auto-merge and Auto-update at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await serve(page, {
      pr: makePR(FOLLOWS_REPO_ON, {
        ci: 'pending',
        autoMergeEnabled: true,
        autoMergeManager: 'forge',
        autoMerge: { state: 'waiting', code: '', message: 'Held for review.' },
        allowedActions: [{ action: 'close' }, { action: 'cancel_auto_merge' }],
      }),
      posts: [],
    });
    await page.goto('/pull-requests.html');

    const dialog = await openActionsDialog(row(page));
    const card = dialog.locator('.details-automation');
    await expect(
      card.getByRole('heading', { name: 'Automation' }),
    ).toBeVisible();
    const switches = card.getByRole('switch');
    await expect(switches).toHaveCount(2);
    await expect(switches.nth(0)).toHaveAccessibleName('Auto-merge');
    await expect(switches.nth(1)).toHaveAccessibleName('Auto-update');
    // The wait is said inside the Auto-merge row, not in a block of its own.
    await expect(card.locator('.details-auto-merge')).toContainText(
      'Held for review.',
    );
    await expect(switches.nth(0)).toHaveAccessibleDescription(
      /Held for review\./,
    );
    await expect(
      dialog.locator('.details-status-block .details-auto-merge'),
    ).toHaveCount(0);
    expect(
      await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    const results = await new AxeBuilder({ page })
      .include('.details-automation')
      .withTags(TAGS)
      .analyze();
    expect(results.violations).toEqual([]);
  });
}
