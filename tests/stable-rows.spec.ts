import AxeBuilder from '@axe-core/playwright';
import {
  type BrowserContext,
  expect,
  type Page,
  type Route,
} from '@playwright/test';
import { togglePicks } from './label-filter-helper';
import { test } from './server-fixture';
import {
  makePR,
  openInitial,
  push,
  snapshot,
  stubStream,
  titles,
} from './stable-rows-helper';

// Live updates land by themselves. A snapshot (poll or SSE push) that adds,
// removes or moves rows waits only while something would be disturbed (an
// action in flight, another modal open, the pointer resting on the list) or
// updates are paused; one that only changes a row's own content updates that
// row in place. The page's EventSource is stubbed so
// the test decides exactly when a snapshot arrives.

// The rows here are about holds and landing, not motion: reduced motion lets
// them land at once instead of waiting on a fade.
test.use({ reducedMotion: 'reduce' });

test.describe('stable rows', () => {
  const initial = [makePR(1), makePR(2)];

  test.beforeEach(async ({ page }) => {
    await stubStream(page);
    await openInitial(page, initial);
  });

  test('a snapshot that adds a row lands by itself, with no button to press', async ({
    page,
  }) => {
    await push(page, [
      makePR(3, { updatedAt: new Date().toISOString() }),
      ...initial,
    ]);

    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
    expect((await titles(page))[0]).toContain('Pull request 3');
    await expect(
      page.getByRole('button', { name: 'Show updates' }),
    ).toHaveCount(0);
    await expect(page.getByText(/updates? available/)).toHaveCount(0);
  });

  test('a snapshot that reorders or removes rows lands by itself too', async ({
    page,
  }) => {
    await push(page, [initial[1]]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);

    await push(page, [makePR(3), initial[1], initial[0]]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
    expect((await titles(page))[0]).toContain('Pull request 3');
  });

  test('rows added wait while the pointer rests on the list, then land when it leaves', async ({
    page,
  }) => {
    await page.locator('#pr-rows .row').first().hover();
    await push(page, [makePR(3), ...initial]);
    await push(page, [
      makePR(1, { title: 'Changed title' }),
      initial[1],
      makePR(3),
    ]);

    // A changed row still updates where it stands; the new row waits.
    await expect(page.locator('#pr-rows .row').first()).toContainText(
      'Changed title',
    );
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);

    await page.mouse.move(2, 2);
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  });

  test('rows wait while a modal other than the details dialog is open, then land', async ({
    page,
  }) => {
    await page.evaluate(() => {
      const d = document.createElement('dialog');
      d.id = 'test-modal';
      d.textContent = 'Another modal';
      document.body.appendChild(d);
      (d as HTMLDialogElement).showModal();
    });
    await push(page, [makePR(3), ...initial]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);

    await page.evaluate(() =>
      (document.getElementById('test-modal') as HTMLDialogElement).close(),
    );
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  });

  test('with the details dialog open the board behind it keeps updating and the dialog follows its pull request', async ({
    page,
  }) => {
    await page.locator('#pr-rows .row').first().locator('button.title').click();
    const dialog = page.getByRole('dialog', { name: /Pull request details/ });
    await expect(dialog).toBeVisible();

    await push(page, [makePR(3), makePR(1, { ci: 'failure' }), initial[1]]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Pull request 1');
    await expect(dialog.getByText(/fail/i).first()).toBeVisible();

    // The pull request leaving the board is said in the dialog, which stays.
    await push(page, [makePR(3), initial[1]]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await expect(dialog).toBeVisible();
  });

  test('keyboard focus on a row holds the list, and the rows land when focus leaves', async ({
    page,
  }) => {
    const open = page.locator('#pr-rows .row').first().locator('button.title');
    await open.focus();
    await push(page, [makePR(3), ...initial]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await expect(open).toBeFocused();
    await open.blur();
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  });

  // Closing a dialog opened from a row hands focus back to the button that
  // opened it, so the list stays held on focus until focus moves.
  test('closing a dialog leaves focus on the row button, and the rows land once it blurs', async ({
    page,
  }) => {
    const open = page.locator('#pr-rows .row').first().locator('button.title');
    await open.click();
    const dialog = page.getByRole('dialog', { name: /Pull request details/ });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();

    await push(page, [makePR(3), ...initial]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await open.blur();
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  });

  // A click leaves focus on the button. The pointer leaving the list must not
  // release a hold that focus still keeps.
  test('after a click and the pointer moving away, focus alone still holds the list', async ({
    page,
  }) => {
    const open = page.locator('#pr-rows .row').first().locator('button.title');
    await open.click();
    const dialog = page.getByRole('dialog', { name: /Pull request details/ });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.mouse.move(2, 2);
    await page.mouse.move(4, 4);

    await push(page, [makePR(3), ...initial]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await expect(open).toBeFocused();
    await open.blur();
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  });

  // The author link is a component's markup in a row the board builds by hand,
  // so it has to be there as soon as the row is redrawn for focus to return.
  // Only a browser has the redraw and the focus.
  test("keyboard focus on a row's author link holds the list until focus leaves", async ({
    page,
  }) => {
    const linked = { authorUrl: 'https://github.com/claude' };
    const next = [makePR(1, linked), makePR(2, linked)];
    await push(page, next);
    const link = page
      .locator('#pr-rows .row', { hasText: 'Pull request 1' })
      .locator('a.author-link');
    await link.focus();
    await push(page, [makePR(3, linked), ...next]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await expect(link).toBeFocused();
    await link.blur();
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  });

  test('applied arrivals are announced once, politely, and a content-only change is not', async ({
    page,
  }) => {
    const region = page.locator('#list-updates-status');
    await expect(region).toHaveAttribute('role', 'status');
    await expect(region).toHaveAttribute('aria-live', 'polite');
    await push(page, [makePR(1, { ci: 'failure' }), initial[1]]);
    await expect(page.locator('#pr-rows .row').first()).toContainText('Failed');
    await expect(region).toHaveText('');

    const next = [makePR(3), makePR(1, { ci: 'failure' }), initial[1]];
    await push(page, next);
    await push(page, next);
    await expect(region).toHaveText('List updated: 1 added');
  });

  test('a content-only change updates the row in place with no Updated just now tag', async ({
    page,
  }) => {
    await push(page, [makePR(1, { ci: 'failure' }), initial[1]]);

    const first = page.locator('#pr-rows .row').first();
    await expect(first).toContainText('Failed');
    await expect(first).toContainText('Pull request 1');
    // A single read, not a retrying assertion: the old tag went away by
    // itself after a couple of seconds, which would let a retry pass.
    expect(await page.getByText('Updated just now').count()).toBe(0);
    await expect(page.locator('#list-updates-status')).toHaveText('');
  });

  test('a touch holds added rows for a moment, then they land', async ({
    page,
  }) => {
    await page.evaluate(() =>
      document.body.dispatchEvent(
        new PointerEvent('pointerup', { pointerType: 'touch', bubbles: true }),
      ),
    );
    await push(page, [makePR(3), ...initial]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  });

  test('a row added that the filters hide is not announced', async ({
    page,
  }) => {
    await page
      .locator('.filter-bar .col-filter[data-col="title"]')
      .fill('Pull request 1');
    await push(page, [makePR(3, { title: 'Something else' }), ...initial]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await page.waitForTimeout(300);
    await expect(page.locator('#list-updates-status')).toHaveText('');
  });

  test('the announcement clears itself after ten seconds', async ({ page }) => {
    await page.clock.install();
    await push(page, [makePR(3), ...initial]);
    await expect(page.locator('#list-updates-status')).toHaveText(
      'List updated: 1 added',
    );
    await page.clock.fastForward(10_500);
    await expect(page.locator('#list-updates-status')).toHaveText('');
  });

  test('when the pull request in the open dialog left the board, closing it puts focus on the first row, not the page', async ({
    page,
  }) => {
    await page.locator('#pr-rows .row').first().locator('button.title').click();
    const dialog = page.getByRole('dialog', { name: /Pull request details/ });
    await expect(dialog).toBeVisible();
    await push(page, [initial[1]]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('#pr-rows button.title').first()).toBeFocused();
  });

  test('losing the window clears the pointer hold, so rows land after an alt-tab', async ({
    page,
  }) => {
    await page.locator('#pr-rows .row').first().hover();
    await push(page, [makePR(3), ...initial]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  });

  test('a refresh the user asked for lands at once, even with the pointer on the list', async ({
    page,
  }) => {
    await page.route('**/api/v1/dashboard/refresh*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot([makePR(3), ...initial])),
      }),
    );
    await page.locator('#pr-rows .row').first().hover();
    await page.evaluate(() =>
      document.getElementById('force-refresh-button')?.click(),
    );
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  });
});

test.describe('stable rows: a long list', () => {
  test.beforeEach(async ({ page }) => {
    await stubStream(page);
  });

  // The first row with any part on screen: its key and where its top sits.
  const anchorRow = (page: Page) =>
    page.evaluate(() => {
      for (const row of document.querySelectorAll<HTMLElement>(
        '#pr-rows .row',
      )) {
        const rect = row.getBoundingClientRect();
        if (rect.bottom > 0)
          return { key: row.dataset.prKey ?? '', top: rect.top };
      }
      return null;
    });

  async function openMany(page: Page, count = 24) {
    // One pull request fails from the start, so the Failing CI pill is already
    // offered: a pill group appearing mid-test would move the page (#3669).
    const many = Array.from({ length: count }, (_, i) =>
      makePR(i + 1, i === 0 ? { ci: 'failure' } : {}),
    );
    await page.route('**/api/v1/dashboard', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot(many)),
      }),
    );
    await page.goto('/pull-requests.html');
    await expect(page.locator('#pr-rows .row')).toHaveCount(count);
    return many;
  }

  // Focus holds the list, so a pushed row waits: nothing moves under the
  // reader. The same insert from a refresh they asked for is the next test.
  test('a row pushed above the viewport waits while a button in the list has focus', async ({
    page,
  }) => {
    const many = await openMany(page);
    await page.evaluate(() => window.scrollTo(0, 600));
    const button = page
      .locator('#pr-rows .row', { hasText: 'Pull request 12' })
      .locator('button.title');
    await button.focus();
    await push(page, [
      makePR(99, { updatedAt: new Date().toISOString() }),
      ...many,
    ]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(24);
    await expect(button).toBeFocused();
  });

  test("a refresh the user asked for keeps the reader's place and focus when a row lands above", async ({
    page,
  }) => {
    const many = await openMany(page);
    await page.route('**/api/v1/dashboard/refresh*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          snapshot([
            makePR(99, { updatedAt: new Date().toISOString() }),
            ...many,
          ]),
        ),
      }),
    );
    await page.evaluate(() => window.scrollTo(0, 600));
    const button = page
      .locator('#pr-rows .row', { hasText: 'Pull request 12' })
      .locator('button.title');
    await button.focus();
    const before = await anchorRow(page);
    await page.evaluate(() =>
      document.getElementById('force-refresh-button')?.click(),
    );
    await expect(page.locator('#pr-rows .row')).toHaveCount(25);
    const after = await anchorRow(page);
    expect(after?.key).toBe(before?.key);
    expect(
      Math.abs((after?.top ?? 0) - (before?.top ?? 0)),
    ).toBeLessThanOrEqual(1);
    await expect(button).toBeFocused();
  });

  test('when the row the page holds on to is removed with rows above it, the next row below keeps its place', async ({
    page,
  }) => {
    const many = await openMany(page);
    await page.evaluate(() => window.scrollTo(0, 1000));
    const anchor = await page.evaluate(() => {
      for (const row of document.querySelectorAll<HTMLElement>(
        '#pr-rows .row',
      )) {
        const rect = row.getBoundingClientRect();
        if (rect.bottom > 0)
          return {
            number: Number(
              row.querySelector('.title-text .num')?.textContent?.slice(1),
            ),
            top: rect.top,
          };
      }
      return null;
    });
    expect(anchor?.number).toBeGreaterThan(2);
    const gone = [
      anchor?.number,
      (anchor?.number ?? 0) - 1,
      (anchor?.number ?? 0) - 2,
    ];
    const next = (anchor?.number ?? 0) + 1;
    const nextRow = page.locator('#pr-rows .row', {
      hasText: `Pull request ${next}`,
    });
    const nextTop = (await nextRow.boundingBox())?.y ?? 0;

    await push(
      page,
      many.filter((pr) => !gone.includes(pr.number)),
    );
    await expect(page.locator('#pr-rows .row')).toHaveCount(21);
    expect(
      Math.abs(((await nextRow.boundingBox())?.y ?? 0) - nextTop),
    ).toBeLessThanOrEqual(1);
  });

  // Only the id can find the button again: its text changed with the title.
  test('focus on a row follows its open button by id when its title changes in the same snapshot as an insert above', async ({
    page,
  }) => {
    const many = await openMany(page);
    await page.evaluate(() => window.scrollTo(0, 600));
    const button = page
      .locator('#pr-rows .row', { hasText: 'Pull request 12' })
      .locator('button.title');
    await button.focus();

    await page.route('**/api/v1/dashboard/refresh*', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          snapshot([
            makePR(99, { updatedAt: new Date().toISOString() }),
            ...many.map((pr) =>
              pr.number === 12 ? { ...pr, title: 'A different title' } : pr,
            ),
          ]),
        ),
      }),
    );
    await page.evaluate(() =>
      document.getElementById('force-refresh-button')?.click(),
    );
    await expect(page.locator('#pr-rows .row')).toHaveCount(25);
    await expect(page.locator('#pr-rows button.title:focus')).toContainText(
      'A different title',
    );
  });

  test('a changed row updates in place without reordering or moving the scroll position', async ({
    page,
  }) => {
    const many = await openMany(page);
    await page.evaluate(() => window.scrollTo(0, 300));
    const before = await page.evaluate(() => window.scrollY);
    const order = await titles(page);

    // The last row becomes the most recently active: Last activity would
    // move it first.
    const next = many.map((pr) =>
      pr.number === 20
        ? { ...pr, ci: 'failure', updatedAt: new Date().toISOString() }
        : pr,
    );
    await push(page, next);
    await expect(
      page.locator('#pr-rows .row', { hasText: 'Pull request 20' }),
    ).toContainText('Failed');
    expect(await titles(page)).toEqual(order);
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
  });

  test('a touch scroll holds added rows until the scroll settles', async ({
    page,
  }) => {
    const many = await openMany(page);
    const t0 = Date.now();
    await page.evaluate(async () => {
      document.body.dispatchEvent(
        new PointerEvent('pointerdown', {
          pointerType: 'touch',
          bubbles: true,
        }),
      );
      for (let y = 100; y <= 400; y += 100) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 300));
      }
    });
    await push(page, [makePR(99), ...many]);
    expect(await page.locator('#pr-rows .row').count()).toBe(24);
    await expect(page.locator('#pr-rows .row')).toHaveCount(25);
    expect(Date.now() - t0).toBeGreaterThan(1000);
  });
});

test.describe('stable rows: choices the server saves', () => {
  // Two repos, since sorting by repository is offered only over more than one (#4680).
  const initial = [makePR(1), makePR(2, { repo: 'alrayyes/other' })];

  test.beforeEach(async ({ page }) => {
    await stubStream(page);
    await openInitial(page, initial);
  });

  test('switching Live updates off stops everything from applying, and a reload starts live', async ({
    page,
  }) => {
    const live = page.locator('.live-control');
    await expect(live).toContainText('Live');
    await live.getByRole('switch', { name: 'Live updates' }).click();
    await expect(live).toContainText('Paused');

    await push(page, [makePR(3), makePR(1, { ci: 'failure' }), initial[1]]);
    await expect(page.locator('.live-control')).toContainText('Paused');
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await expect(page.locator('#pr-rows .row').first()).not.toContainText(
      'Failed',
    );

    // Resuming applies what waited.
    await page.getByRole('switch', { name: 'Live updates' }).click();
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
    await expect(
      page.locator('#pr-rows .row', { hasText: 'Pull request 1' }),
    ).toContainText('Failed');

    // A pause is the page's own, so it does not outlive a reload.
    await live.getByRole('switch', { name: 'Live updates' }).click();
    await expect(live).toContainText('Paused');
    await page.reload();
    await expect(live).toContainText('Live');
    await expect(live).not.toContainText('Paused');
  });

  test('the sort control orders rows and a snapshot never re-sorts them', async ({
    page,
  }) => {
    await page.getByLabel('Sort pull requests by').selectOption('created');
    expect((await titles(page))[0]).toContain('Pull request 1');

    // Pull request 2 becomes the most recently active: Last activity would
    // move it first, Created keeps it where it was.
    await push(page, [
      initial[0],
      makePR(2, {
        repo: 'alrayyes/other',
        updatedAt: new Date().toISOString(),
        title: 'Renamed 2',
      }),
    ]);
    await expect(page.locator('#pr-rows .row').nth(1)).toContainText(
      'Renamed 2',
    );
    expect((await titles(page))[0]).toContain('Pull request 1');

    await page.getByLabel('Sort pull requests by').selectOption('repo');
    await expect(page.getByLabel('Sort pull requests by')).toHaveValue('repo');

    await page.reload();
    await expect(page.getByLabel('Sort pull requests by')).toHaveValue('repo');
  });

  // Pausing saves a choice for the user, so this sits with the other
  // spec that does.
  test('has no axe violations after live rows arrive, with updates switched off', async ({
    page,
  }) => {
    await push(page, [makePR(3), ...initial]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
    await page.getByRole('switch', { name: 'Live updates' }).click();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});

// A saved Repository sort that does not apply over the rows in view is kept
// but not used: the list keeps the server's order and the select reads the
// default (#4680).
test.describe('a saved Repository sort over one repo', () => {
  const rows = [makePR(3), makePR(1), makePR(2, { repo: 'alrayyes/other' })];
  const saveSort = (context: BrowserContext, baseURL: string | undefined) =>
    context.addCookies([
      {
        name: 'forge-board-filters',
        value: encodeURIComponent(
          JSON.stringify({ rev: 2_000_000_000, view: { sort: 'repo' } }),
        ),
        url: baseURL ?? '',
      },
    ]);

  test.beforeEach(async ({ page }) => {
    await stubStream(page);
  });

  test('keeps the server order and a default select, and applies again over two repos', async ({
    page,
    context,
    baseURL,
  }) => {
    await saveSort(context, baseURL);
    await openInitial(page, rows, 3);
    await expect
      .poll(() => titles(page))
      .toEqual(['#1 Pull request 1', '#3 Pull request 3', '#2 Pull request 2']);
    await togglePicks(page, 'repo', 'github:alrayyes/forge-dashboard');
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await expect
      .poll(() => titles(page))
      .toEqual(['#3 Pull request 3', '#1 Pull request 1']);
    await expect(page.getByLabel('Sort pull requests by')).toHaveValue('');
  });

  test('a push that leaves one row takes the controls away, and a push that adds one back returns them', async ({
    page,
    context,
    baseURL,
  }) => {
    await saveSort(context, baseURL);
    await openInitial(page, [rows[1], rows[2]]);
    await expect(page.getByLabel('Sort pull requests by')).toBeVisible();
    await push(page, [rows[1]]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await expect(page.getByLabel('Sort pull requests by')).toBeHidden();
    await expect(page.locator('#shared-group-select')).toBeHidden();
    await push(page, [rows[1], rows[2]]);
    await expect(page.locator('#pr-rows .row')).toHaveCount(2);
    await expect(page.getByLabel('Sort pull requests by')).toBeVisible();
  });
});
