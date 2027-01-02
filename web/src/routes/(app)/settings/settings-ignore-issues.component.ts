// The "Issues" section in Settings (#1630): the Dependency Dashboard switch and
// the ignored title patterns, over a stand-in for GET and PUT /api/v1/settings
// with the shapes api/openapi.yaml describes.
// https://github.com/alrayyes/forge-dashboard/issues/1630
//
// Moved from tests/settings-ignore-issues.spec.ts (#5931): the real Settings
// page over a stand-in server, so nothing here needs the binary. A reload is the
// page mounted again, which reads the settings from the stand-in as before. The
// harness gives the test bodies the part of Playwright's API they were written
// in.

import { beforeEach } from 'vitest';
import {
  AxeBuilder,
  expect,
  page as harness,
  type Page,
  type Route,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import FIXTURE from '#lib/settings-page.fixture.json';
import { setTimezoneSetting } from '#lib/time.svelte.js';
import { settingsBody } from '../../../../../tests/settings-body-helper';

// What the page's other cards ask for, as a fresh server answers it. A test's
// own route for /api/v1/settings is newer, so it wins.
beforeEach(async () => {
  setTimezoneSetting('');
  const answers: Record<string, unknown> = {
    ...FIXTURE.answers,
    '/api/v1/tokens': [],
  };
  // The Display group saves the theme to its own route.
  await harness.route('**/api/v1/settings/theme', (route) =>
    route.fulfill({ json: {} }),
  );
  await harness.route(
    (url) => url.pathname in answers,
    (route) =>
      route.fulfill({
        json: answers[new URL(route.request().url()).pathname],
      }),
  );
});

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

    // A reload: the page again, which reads the settings from the start.
    await page.goto('/settings.html#behaviour');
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
    // A reload: the page again, which reads the settings from the start.
    await page.goto('/settings.html#behaviour');
    await expect(hideBox(page)).toBeChecked();
  });

  test('has a labelled section with the checkbox, an empty state, and the syntax note', async ({
    page,
  }) => {
    await standInSettings(page);
    await page.goto('/settings.html#behaviour');
    await expect(
      section(page).getByRole('heading', { name: 'Issues' }),
    ).toBeVisible();
    // The empty state stays hidden until the settings are read.
    await expect(section(page).locator('#ignored-titles-empty')).toBeVisible();
    await expect(hideBox(page)).not.toBeChecked();
    await expect(section(page).locator('#ignored-titles-empty')).toContainText(
      'No titles are ignored',
    );
    await expect(entries(page)).toHaveCount(0);
    await expect(section(page)).toContainText('RE2');
    await expect(section(page)).toContainText('lookahead');
    await expect(section(page)).toContainText('20');
  });

  test('a failed load turns the controls off and sends nothing', async ({
    page,
  }) => {
    const puts: string[] = [];
    await page.route(
      (url) => url.pathname === '/api/v1/settings',
      (route: Route) => {
        if (route.request().method() === 'PUT') puts.push('put');
        return route.fulfill({ status: 500, body: 'nope' });
      },
    );
    await page.goto('/settings.html#behaviour');
    await expect(status(page)).toContainText(
      'saving is turned off so nothing is overwritten',
    );
    await expect(hideBox(page)).toBeDisabled();
    await expect(add(page)).toBeDisabled();
    expect(puts).toEqual([]);
  });

  test('text typed in Pattern but not added is not saved, and the tab says Unsaved', async ({
    page,
  }) => {
    const server = await standInSettings(page, {
      ignoredTitles: ['^Nightly'],
    });
    await page.goto('/settings.html#behaviour');
    await expect(entries(page)).toHaveCount(1);
    await pattern(page).fill('  ^Weekly report ');
    expect(server.puts).toEqual([]);
    expect(server.stored.ignoredTitles).toEqual(['^Nightly']);
  });

  test('stops at 20 entries without saving, and says why', async ({ page }) => {
    const server = await standInSettings(page, {
      ignoredTitles: Array.from({ length: 20 }, (_, i) => `^Report ${i}`),
    });
    await page.goto('/settings.html#behaviour');
    await expect(entries(page)).toHaveCount(20);
    await addPattern(page, 'one more');
    await expect(section(page).locator('#ignored-titles-error')).toContainText(
      'at most 20',
    );
    expect(server.puts).toEqual([]);
  });

  test('Remove moves focus to the next entry, then the previous, then Pattern', async ({
    page,
  }) => {
    await standInSettings(page, {
      ignoredTitles: ['^One', '^Two', '^Three'],
    });
    await page.goto('/settings.html#behaviour');
    await expect(entries(page)).toHaveCount(3);
    await page.getByRole('button', { name: 'Remove ^Two' }).focus();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('button', { name: 'Remove ^Three' }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('button', { name: 'Remove ^One' }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(pattern(page)).toBeFocused();
  });

  test('counts a pattern in characters: 200 emoji are kept, 201 are refused', async ({
    page,
  }) => {
    await standInSettings(page);
    await page.goto('/settings.html#behaviour');
    const emoji = '\u{1F600}';
    await addPattern(page, emoji.repeat(201));
    await expect(entries(page)).toHaveCount(0);
    await expect(section(page).locator('#ignored-titles-error')).toContainText(
      'at most 200',
    );
    await addPattern(page, emoji.repeat(200));
    await expect(entries(page)).toHaveCount(1);
    await expect(section(page).locator('#ignored-titles-error')).toBeHidden();
  });

  test('Enter in the field adds and saves the pattern, and sends only the list', async ({
    page,
  }) => {
    const server = await standInSettings(page);
    await page.goto('/settings.html#behaviour');
    await pattern(page).fill('^Nightly');
    await pattern(page).press('Enter');
    await expect(entries(page)).toHaveCount(1);
    await expect(status(page)).toHaveText('Saved.');
    expect(server.puts).toEqual([{ ignoredTitles: ['^Nightly'] }]);
  });

  test('removes a pattern, and the empty state returns', async ({ page }) => {
    const server = await standInSettings(page, {
      ignoredTitles: ['^Weekly report', '^Nightly'],
    });
    await page.goto('/settings.html#behaviour');
    await expect(entries(page)).toHaveCount(2);
    await page.getByRole('button', { name: 'Remove ^Weekly report' }).click();
    await expect(entries(page)).toHaveCount(1);
    await page.getByRole('button', { name: 'Remove ^Nightly' }).click();
    await expect(section(page).locator('#ignored-titles-empty')).toBeVisible();
    await expect(status(page)).toHaveText('Saved.');
    expect(server.puts).toHaveLength(2);
    expect(server.stored.ignoredTitles).toEqual([]);
  });

  test('ignores a blank and a repeat that differs only by case', async ({
    page,
  }) => {
    await standInSettings(page);
    await page.goto('/settings.html#behaviour');
    await addPattern(page, '   ');
    await addPattern(page, '^Weekly');
    await addPattern(page, '^weekly');
    await expect(entries(page)).toHaveCount(1);
    await expect(
      pattern(page).getAttribute('aria-invalid'),
    ).resolves.toBeNull();
  });

  test('stops at 20 entries and says so', async ({ page }) => {
    await standInSettings(page, {
      ignoredTitles: Array.from({ length: 20 }, (_, i) => `^Report ${i}`),
    });
    await page.goto('/settings.html#behaviour');
    await expect(entries(page)).toHaveCount(20);
    await addPattern(page, 'one more');
    await expect(entries(page)).toHaveCount(20);
    const error = section(page).locator('#ignored-titles-error');
    await expect(error).toContainText('at most 20');
    await expect(pattern(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(pattern(page)).toHaveAttribute(
      'aria-describedby',
      /ignored-titles-error/,
    );
  });

  test('saving the rebase label sends only the label and keeps the issue settings', async ({
    page,
  }) => {
    const server = await standInSettings(page, {
      hideDependencyDashboard: true,
      ignoredTitles: ['^Weekly report'],
    });
    await page.goto('/settings.html#behaviour');
    await expect(entries(page)).toHaveCount(1);
    await page.getByLabel('Renovate rebase label').fill('refresh');
    await page.getByLabel('Renovate rebase label').press('Enter');
    await expect(page.locator('#renovate-rebase-label-status')).toHaveText(
      'Saved.',
    );
    expect(server.puts).toEqual([{ botRebaseLabel: 'refresh' }]);
    expect(server.stored.ignoredTitles).toEqual(['^Weekly report']);
  });

  test('changing the theme does not touch the issue settings', async ({
    page,
  }) => {
    const server = await standInSettings(page, {
      ignoredTitles: ['^Weekly report'],
    });
    await page.goto('/settings.html#display');
    // Settings loaded means the page has hydrated, so the click reaches its
    // handler instead of landing on server-rendered markup.
    await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
    await page.locator('.theme-segmented label', { hasText: 'Dark' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    expect(server.puts).toEqual([]);
    expect(server.stored.ignoredTitles).toEqual(['^Weekly report']);
  });

  test('shows the server refusing a pattern next to the field, and keeps it in the field', async ({
    page,
  }) => {
    const server = await standInSettings(page);
    await page.goto('/settings.html#behaviour');
    await addPattern(page, '(');
    const error = section(page).locator('#ignored-titles-error');
    await expect(error).toContainText('missing closing )');
    await expect(error).toContainText('ignoredTitles entry 1 ("(")');
    await expect(pattern(page)).toHaveAttribute('aria-invalid', 'true');
    await expect(pattern(page)).toHaveAttribute(
      'aria-describedby',
      /ignored-titles-error/,
    );
    await expect(pattern(page)).toBeFocused();
    await expect(status(page)).not.toHaveText('Saved.');
    await expect(entries(page)).toHaveCount(0);
    await expect(pattern(page)).toHaveValue('(');
    expect(server.stored.ignoredTitles).toEqual([]);
  });

  test('fits a 360px phone with entries and an error, no sideways scroll', async ({
    page,
  }) => {
    await standInSettings(page, {
      ignoredTitles: ['^Weekly report', `^${'a'.repeat(190)}`],
    });
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/settings.html#behaviour');
    await expect(entries(page)).toHaveCount(2);
    await addPattern(page, 'one');
    const widths = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
    // Touch targets are 44px high on a phone.
    for (const target of [
      page.getByRole('button', { name: 'Remove ^Weekly report' }),
      add(page),
      // The label around the box is what a finger hits.
      page.locator('#issue-settings label.check-row'),
    ]) {
      const box = await target.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });

  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`axe, ${scheme}`, () => {
      const scan = (page: Page) =>
        new AxeBuilder({ page })
          .include('#issue-settings')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();

      test.beforeEach(async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
      });

      test('empty', async ({ page }) => {
        await standInSettings(page);
        await page.goto('/settings.html#behaviour');
        await expect(
          section(page).getByRole('heading', { name: 'Issues' }),
        ).toBeVisible();
        await expect(hideBox(page)).toBeVisible();
        await expect(pattern(page)).toBeVisible();
        await expect(add(page)).toBeVisible();
        await expect(
          section(page).locator('#ignored-titles-empty'),
        ).toBeVisible();
        expect((await scan(page)).violations).toEqual([]);
      });

      test('with entries', async ({ page }) => {
        await standInSettings(page, {
          hideDependencyDashboard: true,
          ignoredTitles: ['^Weekly report', '^Nightly'],
        });
        await page.goto('/settings.html#behaviour');
        await expect(
          section(page).getByRole('heading', { name: 'Issues' }),
        ).toBeVisible();
        await expect(hideBox(page)).toBeChecked();
        await expect(entries(page)).toHaveCount(2);
        await expect(
          page.getByRole('button', { name: 'Remove ^Nightly' }),
        ).toBeVisible();
        expect((await scan(page)).violations).toEqual([]);
      });

      test('with an error', async ({ page }) => {
        await standInSettings(page);
        await page.goto('/settings.html#behaviour');
        await addPattern(page, '(');
        await expect(
          section(page).locator('#ignored-titles-error'),
        ).toBeVisible();
        await expect(entries(page)).toHaveCount(0);
        await expect(pattern(page)).toHaveAttribute('aria-invalid', 'true');
        expect((await scan(page)).violations).toEqual([]);
      });
    });
  }
});
