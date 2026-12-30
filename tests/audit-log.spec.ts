import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The audit log journeys that need the browser: clicks that open the forge,
// Back through the history, and a timezone carried from Settings. The page's
// own behaviour and look are in web/src/lib/AuditLog*.component.ts.
// https://github.com/alrayyes/forge-dashboard/issues/7472

const TRACKED = 'acme/widgets';
const TRACKED_URL = `https://github.com/${TRACKED}`;

const forgeCall = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  at: new Date(Date.now() - id * 60_000).toISOString(),
  type: 'forge_call',
  severity: 'info',
  subject: 'merge',
  code: 'done',
  attrs: {
    forge: 'github',
    repo: TRACKED,
    number: String(id),
    initiator: 'user',
  },
  ...over,
});

const request = (id: number) => ({
  id: 100 + id,
  at: new Date(Date.now() - id * 60_000).toISOString(),
  type: 'request',
  severity: id % 2 ? 'info' : 'warn',
  subject: '/api/v1/pulls/merge',
  method: 'POST',
  status: id % 2 ? 200 : 409,
  durationMs: 840,
  actor: 'ryan',
});

// The server answers each type with its own events and remembers the queries.
async function serve(
  page: Page,
  forge = [forgeCall(1), forgeCall(2)],
  requests = [request(1), request(2)],
) {
  const asked: URLSearchParams[] = [];
  // The filter counts are refused, so the pills stay plain.
  await page.route('**/api/v1/server-events/facets*', (route: Route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'counts are off in this test' }),
    }),
  );
  await page.route('**/api/v1/server-events*', (route: Route) => {
    const q = new URL(route.request().url()).searchParams;
    asked.push(q);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        events: q.get('type') === 'request' ? requests : forge,
        cut: false,
      }),
    });
  });
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard([]),
        repos: [
          {
            forge: 'github',
            fullName: TRACKED,
            url: TRACKED_URL,
            hasWebhook: false,
            canManageWebhooks: false,
            ignored: false,
            ignoredPRs: false,
            ignoredIssues: false,
            autoUpdateBranch: false,
            rebaseBots: false,
            autoUpdateBranchOwn: false,
            rebaseBotsOwn: false,
          },
        ],
      }),
    }),
  );
  // A followed forge link goes nowhere real.
  await page
    .context()
    .route('https://github.com/**', (route: Route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: 'forge' }),
    );
  return asked;
}

async function open(page: Page) {
  await page.goto('/audit-log.html');
  await expect(page.getByRole('table')).toBeVisible();
}

const outcome = (page: Page, name: string) =>
  page
    .getByRole('radiogroup', { name: 'Outcome' })
    .getByRole('radio', { name });

test.describe('the audit log (#7472)', () => {
  test('a modified click follows the forge link', async ({ page }) => {
    await serve(page);
    await open(page);
    const link = page.getByRole('link', { name: `${TRACKED}#1` }).first();
    await expect(link).toHaveAttribute('href', `${TRACKED_URL}/issues/1`);
    const popup = page.context().waitForEvent('page');
    await link.click({ modifiers: ['ControlOrMeta'] });
    await popup;
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('a middle click follows the forge link', async ({ page }) => {
    await serve(page);
    await open(page);
    const popup = page.context().waitForEvent('page');
    await page
      .getByRole('link', { name: `${TRACKED}#1` })
      .first()
      .click({ button: 'middle' });
    await popup;
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('Back after a filter change leaves the tab, not the filter', async ({
    page,
  }) => {
    const asked = await serve(page);
    await open(page);
    await outcome(page, 'Warnings and errors').click();
    await page.getByRole('tab', { name: 'API requests' }).click();
    await expect(page).toHaveURL(/tab=requests/);
    await page.goBack();
    await expect(
      page.getByRole('tab', { name: 'Forge actions' }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/outcome=warnings/);
    await expect.poll(() => asked.at(-1)?.get('type')).toBe('forge_call');
  });

  test('times follow a timezone saved through Settings (#7473)', async ({
    page,
  }) => {
    // The save goes through the real Settings control. The server's saved
    // zone is faked from the PUT body, since other specs write the real one.
    let saved = '';
    await page.route('**/api/v1/settings/timezone', (route: Route) => {
      const req = route.request();
      if (req.method() === 'PUT') {
        saved = (req.postDataJSON() as { timezone: string }).timezone;
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ timezone: saved }),
      });
    });
    // Let the page's own first read land, or it can overwrite the pick.
    const first = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/settings/timezone') &&
        res.request().method() === 'GET',
    );
    await page.goto('/settings.html#display');
    await first;
    const put = page.waitForResponse(
      (res) =>
        res.url().includes('/api/v1/settings/timezone') &&
        res.request().method() === 'PUT',
    );
    await page.getByLabel('Time zone').selectOption('Pacific/Auckland');
    expect((await put).ok()).toBe(true);
    await expect(page.getByLabel('Time zone')).toHaveValue('Pacific/Auckland');
    await serve(page, [forgeCall(1, { at: '2026-12-01T23:30:15.000Z' })]);
    await open(page);
    // 23:30 UTC is 12:30 the next day in Auckland, whatever the browser's zone.
    await expect(page.getByRole('table')).toContainText('12:30:15');
    await expect(page.getByRole('table')).toContainText('Wed 2 Dec');
    await expect(page.locator('caption')).toHaveText(
      'Times in Pacific/Auckland, newest first.',
    );
  });

  test('a modified click on the target of a cancelled run still follows the forge link', async ({
    page,
  }) => {
    await serve(
      page,
      [
        forgeCall(1, {
          subject: 'cancel_run',
          attrs: {
            forge: 'github',
            repo: TRACKED,
            number: '1',
            run: '9001',
            initiator: 'user',
          },
        }),
      ],
      [],
    );
    await open(page);
    const link = page.getByRole('link', { name: `${TRACKED}#1` }).first();
    await expect(link).toHaveAttribute('href', `${TRACKED_URL}/issues/1`);
    const popup = page.context().waitForEvent('page');
    await link.click({ modifiers: ['ControlOrMeta'] });
    await popup;
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

for (const leave of ['Escape', 'Back']) {
  test(`at phone width ${leave} closes the Filters sheet and keeps the pick`, async ({
    page,
  }) => {
    // What a browser without CloseWatcher runs, on a page loaded on its own.
    await page.addInitScript(() => {
      delete (window as { CloseWatcher?: unknown }).CloseWatcher;
    });
    await page.setViewportSize({ width: 390, height: 800 });
    await serve(page);
    await page.goto('/audit-log.html');
    const filters = page.getByRole('button', { name: /^Filters/ });
    const sheet = page.locator('dialog#filter-sheet');
    await filters.click();
    await outcome(page, 'Warnings and errors').click();
    await expect(page).toHaveURL(/outcome=/);
    if (leave === 'Back') await page.goBack();
    else await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/outcome=/);
    await filters.click();
    await expect(outcome(page, 'Warnings and errors')).toBeChecked();
  });
}
