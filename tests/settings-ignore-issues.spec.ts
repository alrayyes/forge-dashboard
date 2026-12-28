import { expect, type Page, type Route } from '@playwright/test';
import { test } from './server-fixture';
import { settingsBody } from './settings-body-helper';

// #1630: the "Issues" section in Settings, across a reload. This spec stands in
// for GET and PUT /api/v1/settings with the shapes api/openapi.yaml describes.
// The rest of the section's checks are in
// web/src/lib/settings-ignore-issues.component.ts (#5931).
// https://github.com/alrayyes/forge-dashboard/issues/1630

interface Stored {
  hideDependencyDashboard: boolean;
  ignoredTitles: string[];
}

// A stand-in for the server: PUT changes the fields it sends and keeps the
// rest (#6205), and a
// pattern of "(" is refused the way the real check words it.
async function standInSettings(
  page: Page,
  initial: Partial<Stored> = {},
): Promise<{ stored: Stored; puts: Record<string, unknown>[] }> {
  const state = {
    stored: {
      hideDependencyDashboard: initial.hideDependencyDashboard ?? false,
      ignoredTitles: initial.ignoredTitles ?? [],
    },
    puts: [] as Record<string, unknown>[],
  };
  const response = () =>
    settingsBody({
      githubAppInstalled: false,
      githubAppConfigured: false,
      forgejoUrl: '',
      renovateRebaseLabel: '',
      renovateAuthors: [],
      theme: '',
      ...state.stored,
    });
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route: Route) => {
      const request = route.request();
      if (request.method() === 'PUT') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.puts.push(body);
        const titles = (body.ignoredTitles ?? []) as string[];
        const bad = titles.findIndex((t) => t === '(');
        if (bad >= 0)
          return route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              error: `ignoredTitles entry ${bad + 1} ("("): missing closing )`,
              field: 'ignoredTitles',
            }),
          });
        state.stored = {
          hideDependencyDashboard:
            body.hideDependencyDashboard === undefined
              ? state.stored.hideDependencyDashboard
              : body.hideDependencyDashboard === true,
          ignoredTitles:
            body.ignoredTitles === undefined
              ? state.stored.ignoredTitles
              : titles,
        };
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(response()),
      });
    },
  );
  return state as { stored: Stored; puts: Record<string, unknown>[] };
}

const section = (page: Page) => page.locator('#issue-settings');
const pattern = (page: Page) =>
  section(page).getByRole('textbox', { name: 'Pattern' });
const add = (page: Page) => section(page).getByRole('button', { name: 'Add' });
const status = (page: Page) => page.locator('#issues-status');
const entries = (page: Page) => section(page).locator('#ignored-titles > li');
const hideBox = (page: Page) =>
  section(page).getByRole('checkbox', {
    name: 'Hide the Dependency Dashboard issue',
  });

async function addPattern(page: Page, text: string) {
  await pattern(page).fill(text);
  await add(page).click();
}

test.describe('Settings: Issues (#1630)', () => {
  test('adds a trimmed pattern, saves it on Add, and brings it back on a reload', async ({
    page,
  }) => {
    const server = await standInSettings(page);
    await page.goto('/settings.html#behaviour');
    await addPattern(page, '  ^Weekly report  ');
    await expect(entries(page)).toHaveCount(1);
    await expect(entries(page).first()).toContainText('^Weekly report');
    await expect(pattern(page)).toHaveValue('');
    await expect(
      page.getByRole('button', { name: 'Remove ^Weekly report' }),
    ).toBeVisible();
    await expect(section(page).locator('#ignored-titles-empty')).toBeHidden();

    await expect(status(page)).toHaveText('Saved.');
    expect(server.puts).toEqual([{ ignoredTitles: ['^Weekly report'] }]);
    expect(server.stored.ignoredTitles).toEqual(['^Weekly report']);

    await page.reload();
    await expect(entries(page)).toHaveCount(1);
    await expect(entries(page).first()).toContainText('^Weekly report');
  });

  test('shows the Dependency Dashboard checkbox state and saves it', async ({
    page,
  }) => {
    const server = await standInSettings(page);
    await page.goto('/settings.html#behaviour');
    await hideBox(page).check();
    await expect(status(page)).toHaveText('Saved.');
    expect(server.puts).toEqual([{ hideDependencyDashboard: true }]);
    expect(server.stored.hideDependencyDashboard).toBe(true);
    await page.reload();
    await expect(hideBox(page)).toBeChecked();
  });
});
