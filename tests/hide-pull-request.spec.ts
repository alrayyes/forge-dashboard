import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import {
  actionsFooter,
  chooseFromMenu,
  moreActions,
  openActionsDialog,
} from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { installFakeStream, pushNamedStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { settle } from './settle-helper';

// Hide one pull request, with Undo and a Hidden list (#841). The server owns
// the hiding (POST /api/v1/pull-requests/hide, /unhide, and `hiddenPullRequests`
// plus `includeHidden` on the dashboard), so the page is a stand-in server
// here: it keeps the hidden set and answers the way the real one does.
// https://github.com/alrayyes/forge-dashboard/issues/841

type Hidden = { until: string | null };

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    // Higher numbers are newer, so row 0 is the highest number.
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
    allowedActions: [
      { action: 'merge' },
      { action: 'auto_merge' },
      { action: 'close' },
    ],
    ...overrides,
  };
}

const PRS = [makePR(3), makePR(2), makePR(1)];

// The stand-in server: hides and restores change what the dashboard answers,
// and the posts are recorded so a test can say what was asked.
function standIn(page: Page, initial: Record<number, Hidden> = {}, prs = PRS) {
  const hidden = new Map<number, Hidden>(
    Object.entries(initial).map(([n, h]) => [Number(n), h]),
  );
  const posts: { path: string; body: Record<string, unknown> }[] = [];

  const dashboard = (includeHidden: boolean) =>
    dashboardBody({
      generatedAt: new Date().toISOString(),
      forges: [forgeHealth('github')],
      pullRequests: prs
        .filter((p) => includeHidden || !hidden.has(p.number))
        .map((p) => {
          const h = hidden.get(p.number);
          if (!h) return p;
          return {
            ...p,
            hidden: true,
            ...(h.until ? { hiddenUntil: h.until } : {}),
          };
        }),
      issues: [],
      hiddenPullRequests: hidden.size,
    });

  const answer = (route: Route) => {
    const url = new URL(route.request().url());
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboard(url.searchParams.get('includeHidden') === 'true'),
      ),
    });
  };

  return {
    posts,
    hidden,
    async install() {
      await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
      await page.route('**/api/v1/dashboard*', answer);
      await page.route('**/api/v1/dashboard/refresh*', answer);
      await page.route('**/api/v1/pull-requests/hide', (route: Route) => {
        const body = route.request().postDataJSON();
        posts.push({ path: 'hide', body });
        const until = body.days
          ? new Date(Date.now() + body.days * 86_400_000).toISOString()
          : null;
        hidden.set(body.number, { until });
        return route.fulfill({ status: 204 });
      });
      await page.route('**/api/v1/pull-requests/unhide', (route: Route) => {
        const body = route.request().postDataJSON();
        posts.push({ path: 'unhide', body });
        hidden.delete(body.number);
        return route.fulfill({ status: 204 });
      });
    },
  };
}

const rowOf = (page: Page, title: string) =>
  page.locator('#pr-rows .row').filter({ hasText: title });
const rows = (page: Page) => page.locator('#pr-rows .row');

async function open(
  page: Page,
  initial: Record<number, Hidden> = {},
  { fakeClock = false }: { fakeClock?: boolean } = {},
) {
  const server = standIn(page, initial);
  await server.install();
  // Installed before the page loads so its timers run on the fake clock and a
  // test moves time with runFor instead of sleeping (#1378).
  if (fakeClock) await page.clock.install();
  await page.goto('/pull-requests.html');
  await expect(rows(page).first()).toBeVisible();
  return server;
}

// Opens the dialog of the row with this title and returns its footer, where
// the Hide items are.
async function footerOf(page: Page, title: string) {
  return actionsFooter(await openActionsDialog(rowOf(page, title)));
}

test.describe('hiding one pull request (#841)', () => {
  test('a Dependabot pull request has no Hide buttons in its dialog (#7345)', async ({
    page,
  }) => {
    const server = standIn(page, {}, [
      makePR(2, { author: 'dependabot[bot]', kind: 'dependency' }),
    ]);
    await server.install();
    await page.goto('/bots.html');
    await expect(rows(page).first()).toBeVisible();
    const footer = await footerOf(page, 'Pull request 2');

    await expect(footer.getByRole('button', { name: /^Hide/ })).toHaveCount(0);
  });

  test('the ⋯ menu beside Close offers Hide this pull request and Hide for 7 days, and the footer none', async ({
    page,
  }) => {
    await open(page);
    const footer = await footerOf(page, 'Pull request 2');
    await expect(footer.getByRole('button', { name: /^Hide/ })).toHaveCount(0);

    await moreActions(page).click();
    await expect(
      page.getByRole('menuitem', { name: 'Hide this pull request' }),
    ).toBeVisible();
    await expect(
      page.getByRole('menuitem', { name: 'Hide for 7 days' }),
    ).toBeVisible();
  });

  test('Hide posts for that pull request with no days, and the row leaves at once', async ({
    page,
  }) => {
    const server = await open(page);
    const footer = await footerOf(page, 'Pull request 2');
    await chooseFromMenu(footer.page(), 'Hide this pull request');

    await expect(rowOf(page, 'Pull request 2')).toHaveCount(0);
    expect(server.posts).toEqual([
      {
        path: 'hide',
        body: {
          forge: 'github',
          fullName: 'alrayyes/forge-dashboard',
          number: 2,
        },
      },
    ]);
  });

  test('Hide for 7 days posts days: 7', async ({ page }) => {
    const server = await open(page);
    const footer = await footerOf(page, 'Pull request 2');
    await chooseFromMenu(footer.page(), 'Hide for 7 days');

    await expect(rowOf(page, 'Pull request 2')).toHaveCount(0);
    expect(server.posts[0].body.days).toBe(7);
  });

  test('a status message says what was hidden and has a focusable Undo, and it does not go away', async ({
    page,
  }) => {
    await open(page, {}, { fakeClock: true });
    const footer = await footerOf(page, 'Pull request 2');
    await chooseFromMenu(footer.page(), 'Hide this pull request');

    const status = page.locator('#hide-status');
    await expect(status).toHaveAttribute('role', 'status');
    await expect(status).toContainText('Hid PR #2 ‘Pull request 2’.');
    const undo = status.getByRole('button', { name: 'Undo' });
    await undo.focus();
    await expect(undo).toBeFocused();

    // Longer than a toast lives (6 s): this message is not a toast and stays.
    // This moves page timers only: a removal driven by a CSS animation or by a
    // server push would not be caught by it.
    await page.clock.runFor(10_000);
    await expect(status).toContainText('Hid PR #2');
  });

  test('Undo keeps focus when it is focused the moment the message appears (#4748)', async ({
    page,
  }) => {
    await open(page);
    const footer = await footerOf(page, 'Pull request 2');
    // Focuses Undo in the same task that draws it, the earliest anything can:
    // the dialog's own handback of focus, which runs from its "close" event,
    // must not take it away afterwards.
    await page.evaluate(() => {
      const status = document.getElementById('hide-status');
      if (!status) return;
      new MutationObserver((_records, observer) => {
        const undo = status.querySelector('button');
        if (!undo) return;
        undo.focus();
        observer.disconnect();
      }).observe(status, { childList: true });
    });
    await chooseFromMenu(footer.page(), 'Hide this pull request');
    const undo = page.locator('#hide-status').getByRole('button', {
      name: 'Undo',
    });
    await expect(undo).toBeVisible();
    await settle(page);

    await expect(undo).toBeFocused();
  });

  test('Undo brings the row back', async ({ page }) => {
    const server = await open(page);
    const footer = await footerOf(page, 'Pull request 2');
    await chooseFromMenu(footer.page(), 'Hide this pull request');
    await expect(rowOf(page, 'Pull request 2')).toHaveCount(0);

    await page
      .locator('#hide-status')
      .getByRole('button', { name: 'Undo' })
      .click();

    await expect(rowOf(page, 'Pull request 2')).toHaveCount(1);
    expect(server.posts.map((p) => p.path)).toEqual(['hide', 'unhide']);
    await expect(page.locator('#hide-status')).toContainText('Restored PR #2');
  });

  test('with nothing hidden "0 hidden" is plain text, not a button', async ({
    page,
  }) => {
    await open(page);

    await expect(page.locator('#hidden-prs-toggle')).toBeHidden();
    await expect(page.locator('#hidden-prs-count')).toHaveText('0 hidden');
    await expect(page.getByRole('button', { name: /hidden/ })).toHaveCount(0);
  });

  test('hiding turns "0 hidden" into an "N hidden" button, counting what the server counts', async ({
    page,
  }) => {
    await open(page);
    const footer = await footerOf(page, 'Pull request 2');
    await chooseFromMenu(footer.page(), 'Hide this pull request');

    await expect(page.locator('#hidden-prs-toggle')).toHaveText('1 hidden');
  });
});

test.describe('the Hidden list (#841)', () => {
  const in6Days = () => new Date(Date.now() + 5.2 * 86_400_000).toISOString();

  test('opens a list with repo, number, title and when each comes back', async ({
    page,
  }) => {
    await open(page, { 1: { until: null }, 2: { until: in6Days() } });
    await page.locator('#hidden-prs-toggle').click();

    const list = page.locator('#hidden-prs-list');
    await expect(list.locator('.row')).toHaveCount(2);
    const forever = list.locator('.row').filter({ hasText: 'Pull request 1' });
    await expect(forever).toContainText('alrayyes/forge-dashboard');
    await expect(forever).toContainText('#1');
    await expect(forever.locator('.hidden-chip')).toHaveText('Hidden');
    await expect(
      list.locator('.row').filter({ hasText: 'Pull request 2' }),
    ).toContainText('Hidden · back in 6 days');
  });

  test('the toggle says whether the group is shown', async ({ page }) => {
    await open(page, { 1: { until: null } });
    const toggle = page.locator('#hidden-prs-toggle');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await toggle.click();

    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  test('showing the group leaves the main count and the bulk actions alone, and hiding it returns the list', async ({
    page,
  }) => {
    // All three are out of date, so each would count toward Update all.
    const behind = {
      behind: true,
      allowedActions: [{ action: 'update_branch' }],
    };
    const server = standIn(
      page,
      { 1: { until: null } },
      [3, 2, 1].map((n) => makePR(n, behind)),
    );
    await server.install();
    await page.goto('/pull-requests.html');
    await expect(rows(page)).toHaveCount(2);
    const count = await page.locator('#result-count').innerText();
    const update = page.getByRole('button', { name: 'Update all (2)' });
    await expect(update).toBeVisible();
    const main = await rows(page).allInnerTexts();

    await page.locator('#hidden-prs-toggle').click();
    await expect(page.locator('#hidden-prs-list .row')).toHaveCount(1);

    // The page draws its list again, as it does on every stream snapshot.
    await page.locator('#title-filter').fill('Pull request');
    await expect(rows(page)).toHaveCount(2);
    await expect(page.locator('#result-count')).toContainText('2');
    await expect(update).toBeVisible();
    await page.locator('#title-filter').fill('');
    await expect(page.locator('#result-count')).toHaveText(count);
    await expect(
      page.getByRole('button', { name: 'Update all (3)' }),
    ).toHaveCount(0);

    await page.locator('#hidden-prs-toggle').click();
    await expect(page.locator('#hidden-prs-panel')).toBeHidden();
    expect(await rows(page).allInnerTexts()).toEqual(main);
    await expect(page.locator('#result-count')).toHaveText(count);
  });

  test('Restore posts for that pull request and the row returns', async ({
    page,
  }) => {
    const server = await open(page, { 1: { until: null } });
    await expect(rowOf(page, 'Pull request 1')).toHaveCount(0);
    await page.locator('#hidden-prs-toggle').click();

    await page
      .locator('#hidden-prs-list .row')
      .filter({ hasText: 'Pull request 1' })
      .getByRole('button', { name: /Restore/ })
      .click();

    await expect(rowOf(page, 'Pull request 1')).toHaveCount(1);
    expect(server.posts).toEqual([
      {
        path: 'unhide',
        body: {
          forge: 'github',
          fullName: 'alrayyes/forge-dashboard',
          number: 1,
        },
      },
    ]);
  });

  test('restoring the last one removes the link', async ({ page }) => {
    await open(page, { 1: { until: null } });
    await page.locator('#hidden-prs-toggle').click();
    await page
      .locator('#hidden-prs-list .row')
      .getByRole('button', { name: /Restore/ })
      .click();

    await expect(page.locator('#hidden-prs-toggle')).toBeHidden();
  });

  test('a Restore button names the pull request it restores', async ({
    page,
  }) => {
    await open(page, { 1: { until: null } });
    await page.locator('#hidden-prs-toggle').click();

    await expect(
      page.getByRole('button', { name: 'Restore PR #1 ‘Pull request 1’' }),
    ).toBeVisible();
  });
});

test.describe('opening a hidden pull request (#6268)', () => {
  const entry = (page: Page) =>
    page
      .locator('#hidden-prs-list')
      .getByRole('button', { name: /#1 Pull request 1$/ });
  const dialog = (page: Page) => page.locator('dialog.details-dialog[open]');

  for (const width of [390, 768, 1280]) {
    test(`Enter opens its dialog and closing returns to the entry, at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      const server = await open(page, { 1: { until: null } });
      await page.locator('#hidden-prs-toggle').click();
      const violations = async () =>
        (
          await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze()
        ).violations;
      await expect(entry(page)).toBeVisible();
      expect(await violations()).toEqual([]);

      await entry(page).focus();
      await page.keyboard.press('Enter');

      await expect(dialog(page)).toContainText('This pull request is hidden.');
      await expect(
        dialog(page).getByRole('button', {
          name: 'Restore this pull request',
        }),
      ).toBeVisible();
      await expect(
        dialog(page).getByRole('button', { name: /^Hide/ }),
      ).toHaveCount(0);
      // Focus is not on Restore, so a second Enter restores nothing.
      await expect(dialog(page)).toBeFocused();
      await page.keyboard.press('Enter');
      await settle(page);
      expect(await violations()).toEqual([]);

      await page.keyboard.press('Escape');
      await expect(entry(page)).toBeFocused();
      expect(server.posts).toEqual([]);
    });
  }

  test('Restore in the dialog restores it, closes and focuses its row', async ({
    page,
  }) => {
    const server = await open(page, { 1: { until: null } });
    await page.locator('#hidden-prs-toggle').click();
    await entry(page).click();

    await dialog(page)
      .getByRole('button', { name: 'Restore this pull request' })
      .click();

    await expect(dialog(page)).toHaveCount(0);
    await expect(
      rowOf(page, 'Pull request 1').locator('button.title'),
    ).toBeFocused();
    expect(server.posts.map((p) => p.path)).toEqual(['unhide']);
  });
});

test.describe('hiding is accessible (#841)', () => {
  const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

  test(`the menu items, the status message and the Hidden list have no axe violations (light and dark)`, async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      await test.step(`${scheme}`, async () => {
        await page.emulateMedia({ colorScheme: scheme });

        await open(page, { 1: { until: null } });

        const footer = await footerOf(page, 'Pull request 2');

        expect(
          (await new AxeBuilder({ page }).withTags(tags).analyze()).violations,
        ).toEqual([]);

        await chooseFromMenu(footer.page(), 'Hide this pull request');

        await page.locator('#hidden-prs-toggle').click();

        await expect(page.locator('#hidden-prs-list .row')).toHaveCount(2);

        expect(
          (await new AxeBuilder({ page }).withTags(tags).analyze()).violations,
        ).toEqual([]);
      });
    }
  });

  test('the "N hidden" switch has no axe violations at 768px (light and dark)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 768, height: 900 });
    for (const scheme of ['light', 'dark'] as const) {
      await test.step(scheme, async () => {
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, { 1: { until: null } });
        const footer = await footerOf(page, 'Pull request 2');
        await chooseFromMenu(footer.page(), 'Hide this pull request');
        const toggle = page.locator('#hidden-prs-toggle');
        // Pull request 1 was hidden already, so the settled count is 2. "1 hidden"
        // is only the count before the Hide has been answered.
        await expect(toggle).toHaveText('2 hidden');
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
        expect(
          (await new AxeBuilder({ page }).withTags(tags).analyze()).violations,
        ).toEqual([]);
      });
    }
  });

  test('the Undo, toggle and Restore targets are at least 24px', async ({
    page,
  }) => {
    await open(page, { 1: { until: null } });
    const footer = await footerOf(page, 'Pull request 2');
    await chooseFromMenu(footer.page(), 'Hide this pull request');
    await page.locator('#hidden-prs-toggle').click();

    const targets = [
      page.locator('#hide-status').getByRole('button', { name: 'Undo' }),
      page.locator('#hidden-prs-toggle'),
      page
        .locator('#hidden-prs-list')
        .getByRole('button', { name: /Restore/ })
        .first(),
    ];
    for (const target of targets) {
      const box = await target.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(24);
      expect(box?.height).toBeGreaterThanOrEqual(24);
    }
  });
});

// #6431: the row follows the server's answer to the Hide or Restore, not the
// re-read of every forge that comes after it.
test.describe('hiding while the re-read has not answered (#6431)', () => {
  // The re-read is never answered.
  const holdReread = (page: Page) =>
    page.route('**/api/v1/dashboard/refresh*', () => {});

  test('the row leaves, and Undo brings it back where it was', async ({
    page,
  }) => {
    await open(page);
    await holdReread(page);
    const footer = await footerOf(page, 'Pull request 2');
    await chooseFromMenu(footer.page(), 'Hide this pull request');

    await expect(rows(page)).toHaveCount(2);
    const undo = page.locator('#hide-status button');
    await expect(undo).toBeFocused();
    await undo.click();

    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).nth(1)).toContainText('Pull request 2');
  });

  test('Restore from the Hidden list brings the row back', async ({ page }) => {
    await open(page, { 2: { until: null } });
    await holdReread(page);
    await page.getByRole('button', { name: /^\d+ hidden/ }).click();
    await page.getByRole('button', { name: /^Restore.*#2/ }).click();

    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).nth(1)).toContainText('Pull request 2');
  });

  // A subject event is applied to the snapshot the page holds.
  const renameThree = (page: Page) =>
    pushNamedStream(page, 'subject', {
      kind: 'pullRequest',
      forge: 'github',
      repo: 'alrayyes/forge-dashboard',
      number: 3,
      pullRequest: { ...PRS[0], title: 'Renamed three' },
    });

  test('a hidden row stays away when another one changes', async ({ page }) => {
    await installFakeStream(page);
    await open(page);
    await holdReread(page);
    const footer = await footerOf(page, 'Pull request 2');
    await chooseFromMenu(footer.page(), 'Hide this pull request');
    await expect(rows(page)).toHaveCount(2);

    await renameThree(page);
    await page.mouse.move(0, 0);

    await expect(rowOf(page, 'Renamed three')).toBeVisible();
    await expect(rows(page)).toHaveCount(2);
    await expect(page.getByRole('button', { name: /^1 hidden/ })).toBeVisible();
  });

  test('a restored row stays when another one changes', async ({ page }) => {
    await installFakeStream(page);
    await open(page, { 2: { until: null } });
    await holdReread(page);
    await page.getByRole('button', { name: /^\d+ hidden/ }).click();
    await page.getByRole('button', { name: /^Restore.*#2/ }).click();
    await expect(rows(page)).toHaveCount(3);

    await renameThree(page);
    await page.mouse.move(0, 0);

    await expect(rowOf(page, 'Renamed three')).toBeVisible();
    await expect(rows(page)).toHaveCount(3);
  });

  test('a restored dependency pull request stays off this list', async ({
    page,
  }) => {
    const server = standIn(page, { 4: { until: null } }, [
      ...PRS,
      makePR(4, { kind: 'dependency' }),
    ]);
    await server.install();
    await page.goto('/pull-requests.html');
    await expect(rows(page)).toHaveCount(3);
    await holdReread(page);
    await page.getByRole('button', { name: /^\d+ hidden/ }).click();
    await page.getByRole('button', { name: /^Restore.*#4/ }).click();

    await expect(page.locator('#hide-status')).toContainText('Restored');
    await expect(
      page.getByRole('button', { name: /^\d+ hidden/ }),
    ).toBeHidden();
    await expect(rows(page)).toHaveCount(3);
  });
});
