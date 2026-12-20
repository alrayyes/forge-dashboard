import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { installFakeStream, setStreamDown } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { branchFields, mainBranchPageOf } from './nav-counts-helper';
import { refreshedBody } from './refreshed-body-helper';
import { test } from './server-fixture';

// One live control (status, updated time, Live updates switch, refresh)
// leads the right-hand group of every list card header. Design: docs/ui-audit-2026-11/stitch/
// live-control-live-desktop-1280.png, live-control-paused-desktop-1280.png and
// live-control-bots-desktop-1280.png.
// https://github.com/alrayyes/forge-dashboard/issues/3699

const SIZES = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];

const ago = (seconds: number) =>
  new Date(Date.now() - seconds * 1000).toISOString();

async function mockDashboard(page: Page, generatedAt = ago(12)) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  const answer = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt,
          readIntervalSeconds: 60,
          forges: [forgeHealth('github')],
          pullRequests: [],
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
          firstRefreshDone: true,
        }),
      ),
    });
  await page.route('**/api/v1/dashboard*', answer);
  // Main branches' Refresh asks for this first (#7125).
  await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(refreshedBody()),
    }),
  );
}

async function mockBranches(page: Page) {
  await mockDashboard(page);
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...mainBranchPageOf(['passed', 'failed']),
        generatedAt: ago(12),
      }),
    }),
  );
}

const CARDS = [
  {
    name: 'Pull requests',
    path: '/pull-requests.html',
    card: 'Open pull requests',
  },
  { name: 'Bots', path: '/bots.html', card: 'Open pull requests' },
  { name: 'Issues', path: '/issues.html', card: 'Open issues' },
  { name: 'Releases', path: '/releases.html', card: 'Open pull requests' },
];

const control = (page: Page) => page.locator('.live-control');

for (const c of CARDS) {
  test.describe(`${c.name} live control (#3699)`, () => {
    test('is the last control in the card header, with the live status and time', async ({
      page,
    }) => {
      await mockDashboard(page);
      await page.goto(c.path);
      await expect(control(page)).toHaveCount(1);
      await expect(control(page)).toContainText(/\d+s ago/);
      // At the right end of the card header, after the count, Sort and the
      // actions, as the #5896 design draws it.
      const last = page
        .locator(
          `section[aria-label="${c.card}"] .board-head-controls > :not(.sr-only, .live-details)`,
        )
        .last();
      await expect(last).toHaveClass(/live-control/);
    });

    test('switched off reads Paused, and the old pieces are gone', async ({
      page,
    }) => {
      await mockDashboard(page);
      await page.goto(c.path);
      const toggle = control(page).getByRole('switch', {
        name: 'Live updates',
      });
      await expect(toggle).toBeChecked();
      await toggle.press('Space');
      await expect(toggle).not.toBeChecked();
      await expect(control(page)).toContainText('Paused');
      await expect(control(page)).toContainText(/\d+s ago/);
      await expect(page.getByText('Refreshed', { exact: false })).toHaveCount(
        0,
      );
      await expect(page.locator('.updates-bar')).toHaveCount(0);
      await expect(page.locator('#updates-paused-hint')).toHaveCount(0);
      await toggle.press('Space');
      await expect(toggle).toBeChecked();
      await expect(control(page)).toContainText('Live');
    });

    test('is accessible at 360, 390 and 1280', async ({ page }) => {
      await mockDashboard(page);
      await page.goto(c.path);
      for (const size of SIZES) {
        await page.setViewportSize(size);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(results.violations, `${size.width}px`).toEqual([]);
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
          `${size.width}px overflow`,
        ).toBe(0);
        if (size.width < 761) {
          const targets = control(page).locator('button');
          await expect(targets).toHaveCount(2);
          for (const b of await targets.all()) {
            const box = await b.boundingBox();
            expect(
              box?.height,
              `${size.width}px target`,
            ).toBeGreaterThanOrEqual(44);
            expect(box?.width, `${size.width}px target`).toBeGreaterThanOrEqual(
              44,
            );
          }
        }
      }
    });
  });
}

// #6137: the switch is scanned off as well as on, in both themes.
for (const scheme of ['light', 'dark'] as const) {
  test(`is accessible switched off in ${scheme} at 390, 820 and 1280`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await mockDashboard(page);
    await page.goto('/pull-requests.html');
    await control(page).getByRole('switch', { name: 'Live updates' }).click();
    await expect(control(page)).toContainText('Paused');
    for (const width of [390, 820, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations, `${width}px`).toEqual([]);
    }
  });
}

test.describe('Branches live control (#3699)', () => {
  test('is accessible at 360, 390 and 1280', async ({ page }) => {
    await mockBranches(page);
    await page.goto('/');
    await expect(control(page)).toBeVisible();
    for (const size of SIZES) {
      await page.setViewportSize(size);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations, `${size.width}px`).toEqual([]);
    }
  });
});

// The time is when the rows on screen were read, so it holds still while
// updates are held and moves to the newest snapshot on Resume (#3699).
async function stubStream(page: Page) {
  await page.addInitScript(() => {
    class StubEventSource {
      onmessage: ((e: { data: string }) => void) | null = null;
      constructor() {
        (window as unknown as { __es: StubEventSource }).__es = this;
      }
      close() {}
      addEventListener() {}
    }
    (window as unknown as { EventSource: unknown }).EventSource =
      StubEventSource;
    (window as unknown as { __push: (d: unknown) => void }).__push = (data) =>
      (window as unknown as { __es: StubEventSource }).__es.onmessage?.({
        data: JSON.stringify(data),
      });
  });
}

const snap = (generatedAt: string) =>
  dashboardBody({
    generatedAt,
    readIntervalSeconds: 60,
    forges: [forgeHealth('github')],
    pullRequests: [],
    issues: [],
    openIssueCount: 0,
    repos: [],
    hiddenDrafts: 0,
    firstRefreshDone: true,
  });

async function pushSnapshot(page: Page, generatedAt: string) {
  await page.waitForFunction(
    () =>
      (window as unknown as { __es?: { onmessage: unknown } }).__es
        ?.onmessage != null,
  );
  await page.evaluate(
    (d) => (window as unknown as { __push: (x: unknown) => void }).__push(d),
    snap(generatedAt),
  );
}

for (const c of CARDS) {
  test.describe(`${c.name} updated time while paused (#3699)`, () => {
    test('holds still while paused and moves on Resume', async ({ page }) => {
      await stubStream(page);
      await mockDashboard(page, ago(7200));
      await page.goto(c.path);
      const live = control(page);
      await expect(live).toContainText('2h ago');
      await live.getByRole('switch', { name: 'Live updates' }).click();
      await pushSnapshot(page, ago(5));
      // Give a wrongly advanced time a moment to show.
      await page.waitForTimeout(400);
      await expect(live).toContainText('2h ago');
      await live.getByRole('switch', { name: 'Live updates' }).click();
      await expect(live).toContainText(/\d+s ago/);
    });

    test('keeps counting from the old time when a refresh fails', async ({
      page,
    }) => {
      await mockDashboard(page, ago(7200));
      await page.route('**/api/v1/dashboard/refresh*', (route: Route) =>
        route.fulfill({ status: 500, body: 'nope' }),
      );
      await page.goto(c.path);
      const live = control(page);
      await expect(live).toContainText('2h ago');
      await live.getByRole('button', { name: 'Refresh now' }).click();
      await expect(page.getByText(/Could not refresh/).first()).toBeVisible();
      await expect(live).toContainText('2h ago');
    });
  });
}

// Main branches holds a page that arrives while paused, draws it on Resume,
// and draws a refresh the user asked for at once (#3699).
test.describe('Branches pause and refresh (#3699)', () => {
  const rows = (page: Page) => page.locator('[data-testid="main-branch-row"]');
  const pageOf = (statuses: string[], generatedAt: string) => ({
    ...mainBranchPageOf(statuses),
    generatedAt,
  });

  async function open(page: Page) {
    await stubStream(page);
    await mockDashboard(page);
    let current = pageOf(['passed', 'failed'], ago(3600));
    await page.route('**/api/v1/main-branches', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(current),
      }),
    );
    await page.goto('/');
    await expect(rows(page)).toHaveCount(2);
    return {
      serve: (next: typeof current) => {
        current = next;
      },
    };
  }

  const pushPage = async (page: Page, next: unknown) => {
    await page.waitForFunction(
      () =>
        (window as unknown as { __es?: { onmessage: unknown } }).__es
          ?.onmessage != null,
    );
    await page.evaluate(
      (d) => (window as unknown as { __push: (x: unknown) => void }).__push(d),
      { ...snap(ago(5)), ...branchFields(next) },
    );
  };

  test('the control is last in the header', async ({ page }) => {
    await open(page);
    await expect(page.locator('.mb-header > :first-child')).toHaveText(
      'Main branches',
    );
    await expect(
      page
        .locator('.board-head-controls > :not(.sr-only, .live-details)')
        .last(),
    ).toHaveClass(/live-control/);
  });

  test('a page that arrives while paused waits for Resume', async ({
    page,
  }) => {
    await open(page);
    const live = control(page);
    await expect(live).toContainText('1h ago');
    await live.getByRole('switch', { name: 'Live updates' }).click();
    await expect(page.locator('#list-updates-status')).toHaveText(
      'Live updates paused',
    );
    await pushPage(page, pageOf(['passed', 'failed', 'running'], ago(5)));
    await page.waitForTimeout(400);
    await expect(rows(page)).toHaveCount(2);
    await expect(live).toContainText('1h ago');
    await live.getByRole('switch', { name: 'Live updates' }).click();
    await expect(rows(page)).toHaveCount(3);
    await expect(live).toContainText(/\d+s ago/);
  });

  test('a refresh the user asks for draws at once, even paused', async ({
    page,
  }) => {
    const server = await open(page);
    await control(page).getByRole('switch', { name: 'Live updates' }).click();
    server.serve(pageOf(['passed', 'failed', 'running'], ago(5)));
    await control(page).getByRole('button', { name: 'Refresh now' }).click();
    await expect(rows(page)).toHaveCount(3);
  });

  test('a press while refreshing is ignored and focus stays', async ({
    page,
  }) => {
    await open(page);
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/v1/main-branches', async (route: Route) => {
      calls++;
      await gate;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(pageOf(['passed', 'failed'], ago(2))),
      });
    });
    const refresh = control(page).getByRole('button', { name: 'Refresh now' });
    await refresh.focus();
    await refresh.press('Enter');
    await expect(refresh).toHaveAttribute('aria-disabled', 'true');
    await expect(refresh).toHaveClass(/is-refreshing/);
    await refresh.press('Enter');
    await expect(refresh).toBeFocused();
    release();
    await expect(refresh).not.toHaveAttribute('aria-disabled', 'true');
    expect(calls).toBe(1);
  });

  test('a failed refresh is announced and keeps the rows and the time', async ({
    page,
  }) => {
    await open(page);
    await page.route('**/api/v1/main-branches', (route: Route) =>
      route.fulfill({ status: 500, body: 'nope' }),
    );
    await control(page).getByRole('button', { name: 'Refresh now' }).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Could not refresh' }),
    ).toBeVisible();
    await expect(rows(page)).toHaveCount(2);
    await expect(control(page)).toContainText('1h ago');
  });
});

test('a refresh that fails with no rows on screen raises one alert, not two', async ({
  page,
}) => {
  await mockDashboard(page);
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({ status: 500, body: 'nope' }),
  );
  await page.goto('/');
  await expect(page.getByRole('alert')).toHaveCount(1);
  await control(page).getByRole('button', { name: 'Refresh now' }).click();
  await expect(page.getByRole('alert')).toHaveCount(1);
});

// #6135: each page hands what it hears to its control. Only the assembled page
// has the feed, the stream and the control together.
test.describe('Not updating (#6135)', () => {
  const word = (page: Page) => control(page).locator('.live-status');
  // In steps: a retry or a read lands between timers, so one long jump can
  // end before its answer does.
  const backToLive = (page: Page) =>
    expect(async () => {
      await page.clock.runFor(10_000);
      await expect(word(page)).toHaveText('Live', { timeout: 500 });
    }).toPass();

  test('Pull requests says it when reads fail, and recovers', async ({
    page,
  }) => {
    let lost = false;
    await page.clock.install();
    await mockDashboard(page);
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      lost ? route.abort() : route.fallback(),
    );
    await installFakeStream(page);
    await page.goto('/pull-requests.html');
    await expect(control(page)).toContainText(/\d+s ago/);
    await expect(word(page)).toHaveText('Live');

    lost = true;
    await page.clock.runFor(150_000);
    await expect(word(page)).toHaveText('Not updating');

    lost = false;
    await backToLive(page);
  });

  for (const [name, path] of [
    ['Pull requests', '/pull-requests.html'],
    ['Main branches', '/'],
  ]) {
    test(`${name} says it while the stream is down, and recovers`, async ({
      page,
    }) => {
      await page.clock.install();
      await mockBranches(page);
      await installFakeStream(page);
      await page.goto(path);
      await expect(control(page)).toContainText(/\d+s ago/);
      await expect(word(page)).toHaveText('Live');

      await setStreamDown(page, true);
      // Past every retry the page used to give up after.
      await page.clock.runFor(180_000);
      await expect(word(page)).toHaveText('Not updating');

      await setStreamDown(page, false);
      await backToLive(page);
    });
  }
});

// #6135: the longer words must not turn the group into a tall block.
for (const [word, forges, lost] of [
  ['Not updating', [forgeHealth('github')], true],
  ['Slow to answer', [{ ...forgeHealth('github'), cause: 'slow' }], false],
] as const) {
  test(`"${word}" keeps the buttons beside it on a phone`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install();
    await mockDashboard(page);
    await page.route('**/api/v1/dashboard*', async (route: Route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: ago(12),
            readIntervalSeconds: 60,
            forges: [...forges],
            firstRefreshDone: true,
            pullRequests: [],
            issues: [],
            repos: [],
            hiddenDrafts: 0,
          }),
        ),
      });
    });
    await installFakeStream(page);
    await page.goto('/pull-requests.html');
    await expect(control(page)).toContainText(/\d+s ago/);
    if (lost) {
      await setStreamDown(page, true);
      await page.clock.runFor(90_000);
    }
    await expect(control(page).locator('.live-status')).toHaveText(word);
    const box = await control(page).boundingBox();
    expect(box?.height).toBeLessThanOrEqual(48);
  });
}
