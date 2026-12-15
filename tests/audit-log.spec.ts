import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The Audit log page built to the #7072 mockups: two tabs with their own
// filters, linked targets that open the item dialog in place, a By column that
// is never empty, and the address that carries the view.
// https://github.com/alrayyes/forge-dashboard/issues/7472

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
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
async function serve(page: Page, forge = [forgeCall(1), forgeCall(2)]) {
  const asked: URLSearchParams[] = [];
  await page.route('**/api/v1/server-events*', (route: Route) => {
    const q = new URL(route.request().url()).searchParams;
    asked.push(q);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        events: q.get('type') === 'request' ? [request(1), request(2)] : forge,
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
  await page.route('**/api/v1/issues/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...issueDetailsBody({
          ...pullRequestDetailsBody({
            description: {
              text: 'Dummy text',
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
        }),
        state: 'open',
      }),
    }),
  );
  return asked;
}

async function open(page: Page, search = '') {
  await page.goto(`/audit-log.html${search}`);
  await expect(page.getByRole('table')).toBeVisible();
}

const pill = (page: Page, group: string, name: string) =>
  page.getByRole('group', { name: group }).getByRole('button', { name });

test.describe('the audit log (#7472)', () => {
  test('a plain click on a target opens its dialog here', async ({ page }) => {
    await serve(page);
    await open(page);
    await page
      .getByRole('link', { name: `${TRACKED}#1` })
      .first()
      .click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/audit-log.html');
  });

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

  test('a target in an untracked repository is plain text', async ({
    page,
  }) => {
    await serve(page, [
      forgeCall(1, {
        attrs: { forge: 'github', repo: 'stranger/elsewhere', number: '4' },
      }),
    ]);
    await open(page);
    await expect(page.getByText('stranger/elsewhere#4')).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'stranger/elsewhere#4' }),
    ).toHaveCount(0);
  });

  test('neither view has an empty By column', async ({ page }) => {
    await serve(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page);
    for (const tab of ['Forge actions', 'API requests']) {
      await page.getByRole('tab', { name: tab }).click();
      await expect(page.getByRole('tab', { name: tab })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      const cells = page.locator('tbody td.by');
      await expect(cells.first()).toBeVisible();
      for (const text of await cells.allInnerTexts()) {
        expect(text.trim()).not.toBe('');
      }
    }
  });

  test('Clear filters shows off the default and resets only this tab', async ({
    page,
  }) => {
    await serve(page);
    await open(page);
    const clear = page.getByRole('button', { name: 'Clear filters' });
    await expect(clear).toHaveCount(0);
    await pill(page, 'Outcome', 'Warnings and errors').click();
    await expect(clear).toHaveCount(1);
    await page.getByRole('tab', { name: 'API requests' }).click();
    await expect(clear).toHaveCount(0);
    await page.getByRole('tab', { name: 'Forge actions' }).click();
    await clear.click();
    await expect(clear).toHaveCount(0);
    await expect(pill(page, 'Outcome', 'Any')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('Back after a filter change leaves the tab, not the filter', async ({
    page,
  }) => {
    const asked = await serve(page);
    await open(page);
    await pill(page, 'Outcome', 'Warnings and errors').click();
    await page.getByRole('tab', { name: 'API requests' }).click();
    await expect(page).toHaveURL(/tab=requests/);
    await page.goBack();
    await expect(
      page.getByRole('tab', { name: 'Forge actions' }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/outcome=warnings/);
    await expect.poll(() => asked.at(-1)?.get('type')).toBe('forge_call');
  });

  test('a custom range in the address filters the rows after a reload', async ({
    page,
  }) => {
    const asked = await serve(page);
    await open(page, '?when=custom&from=2026-12-01T08:00&to=2026-12-02T09:30');
    expect(asked[0].get('since')).toBe(
      new Date('2026-12-01T08:00').toISOString(),
    );
    expect(asked[0].get('until')).toBe(
      new Date('2026-12-02T09:30').toISOString(),
    );
  });

  test('times follow a timezone saved through Settings (#7473)', async ({
    page,
  }) => {
    // The save goes through the real Settings control and the real server,
    // not a mocked answer.
    await page.goto('/settings.html#display');
    const save = (zone: string) => {
      const saved = page.waitForResponse(
        (res) =>
          res.url().includes('/api/v1/settings/timezone') &&
          res.request().method() === 'PUT',
      );
      return page
        .getByLabel('Time zone')
        .selectOption(zone)
        .then(() => saved)
        .then((res) => expect(res.ok()).toBe(true));
    };
    await save('Pacific/Auckland');
    await expect(page.getByLabel('Time zone')).toHaveValue('Pacific/Auckland');
    try {
      await serve(page, [forgeCall(1, { at: '2026-12-01T23:30:15.000Z' })]);
      await open(page);
      // 23:30 UTC is 12:30 the next day in Auckland, whatever the browser's zone.
      await expect(page.getByRole('table')).toContainText('12:30:15');
      await expect(page.getByRole('table')).toContainText('Wed 2 Dec');
      await expect(page.locator('caption')).toHaveText(
        'Times in Pacific/Auckland, newest first.',
      );
    } finally {
      await page.goto('/settings.html#display');
      await save('');
    }
  });

  test('with no timezone saved the page names none', async ({ page }) => {
    await serve(page);
    await open(page);
    await expect(page.locator('caption')).toHaveText(
      'Times in your timezone, newest first.',
    );
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe finds nothing on either tab (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await serve(page);
      await open(page);
      for (const tab of ['Forge actions', 'API requests']) {
        await page.getByRole('tab', { name: tab }).click();
        await expect(page.getByRole('table')).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(AXE_TAGS)
          .analyze();
        expect(results.violations).toEqual([]);
      }
    });
  }
});
