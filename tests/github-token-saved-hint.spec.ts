import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';
import { settingsBody } from './settings-body-helper';

// The GitHub token kept its "leave blank to keep the saved one" instruction in
// a paragraph above the field. It now says it in a helper line under the input,
// tied to it with aria-describedby, next to the field hint and any field error.
// https://github.com/alrayyes/forge-dashboard/issues/3409

function settings(githubTokenSet: boolean) {
  return settingsBody({
    githubUsername: '',
    githubTokenSet,
    githubAppConfigured: false,
    forgejoUrl: 'https://git.example.com',
    forgejoUsername: '',
    renovateRebaseLabel: '',
    renovateAuthors: [],
    theme: '',
    hideDependencyDashboard: false,
    ignoredTitles: [],
    ignoredCounts: [],
  });
}

async function standIn(
  page: Page,
  saved: boolean,
  put?: { status: number; body: unknown },
) {
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    (route) => {
      if (route.request().method() === 'PUT') {
        return route.fulfill({
          status: put?.status ?? 200,
          contentType: 'application/json',
          body: JSON.stringify(put?.body ?? settings(true)),
        });
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(settings(saved)),
      });
    },
  );
}

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

const ids = (value: string | null) =>
  (value ?? '').split(/\s+/).filter(Boolean);

test.describe('GitHub token saved hint', () => {
  const prefix = 'github';
  const empty = 'ghp_…';

  test('a saved token gets a helper line tied to the input', async ({
    page,
  }) => {
    await standIn(page, true);
    await page.goto('/settings.html#connections');
    const input = page.locator(`#${prefix}-token`);
    const helper = page.locator(`#${prefix}-token-saved`);
    await expect(helper).toBeVisible();
    await expect(helper).toContainText('Token saved');
    await expect(helper).toContainText('Leave blank to keep');
    await expect(input).toHaveAttribute('placeholder', 'Unchanged');
    expect(ids(await input.getAttribute('aria-describedby'))).toContain(
      `${prefix}-token-saved`,
    );
  });

  test('no saved token shows no helper', async ({ page }) => {
    await standIn(page, false);
    await page.goto('/settings.html#connections');
    const input = page.locator(`#${prefix}-token`);
    await expect(input).toBeVisible();
    await expect(page.locator(`#${prefix}-token-saved`)).toHaveCount(0);
    await expect(input).toHaveAttribute('placeholder', empty);
    expect(ids(await input.getAttribute('aria-describedby'))).not.toContain(
      `${prefix}-token-saved`,
    );
  });

  test('a saved token with a field error describes the input by saved, hint and error', async ({
    page,
  }) => {
    await standIn(page, true, {
      status: 400,
      body: { error: 'That token was refused.', field: `${prefix}Token` },
    });
    await page.goto('/settings.html#connections');
    await page.fill(`#${prefix}-token`, 'not-a-token');
    await page.click('#save-connections-button');
    await expect(page.locator(`#${prefix}-token-error`)).toBeVisible();
    const input = page.locator(`#${prefix}-token`);
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(ids(await input.getAttribute('aria-describedby'))).toEqual([
      `${prefix}-token-saved`,
      `${prefix}-token-hint`,
      `${prefix}-token-error`,
    ]);
  });

  test('saving a first token switches the helper and placeholder with no reload', async ({
    page,
  }) => {
    await standIn(page, false, {
      status: 200,
      body: settings(true),
    });
    await page.goto('/settings.html#connections');
    const input = page.locator(`#${prefix}-token`);
    await expect(page.locator(`#${prefix}-token-saved`)).toHaveCount(0);
    await input.fill('a-fresh-token');
    await page.click('#save-connections-button');
    await expect(page.locator('#connections-status')).toHaveText('Saved.');
    await expect(page.locator(`#${prefix}-token-saved`)).toBeVisible();
    await expect(input).toHaveAttribute('placeholder', 'Unchanged');
    expect(ids(await input.getAttribute('aria-describedby'))).toContain(
      `${prefix}-token-saved`,
    );
  });

  test('a saved token has no axe violations', async ({ page }) => {
    await standIn(page, true);
    await page.goto('/settings.html#connections');
    await expect(page.locator(`#${prefix}-token-saved`)).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
    expect(results.violations).toEqual([]);
  });

  test('a saved token with a field error has no axe violations', async ({
    page,
  }) => {
    await standIn(page, true, {
      status: 400,
      body: { error: 'That token was refused.', field: `${prefix}Token` },
    });
    await page.goto('/settings.html#connections');
    await page.fill(`#${prefix}-token`, 'not-a-token');
    await page.click('#save-connections-button');
    await expect(page.locator(`#${prefix}-token-error`)).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
    expect(results.violations).toEqual([]);
  });
});
