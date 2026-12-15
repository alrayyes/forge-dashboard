import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// When the pipeline dialog can't load its checks, a Copy button sits beside
// Retry and puts the error line and what the board asked for on the clipboard
// as plain text. The text itself is the component test's to pin; this proves
// the button is on the page, copies, says so, falls back where the clipboard is
// refused, and leaves Retry and its focus alone.

const PULL = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'Add structured logging',
  url: 'https://example.com/42',
  author: 'claude',
  draft: false,
  ci: 'failure',
  checks: { passed: 1, running: 0, waiting: 0, failed: 1 },
  labels: [],
  createdAt: new Date(Date.now() - 3600_000).toISOString(),
  updatedAt: new Date(Date.now() - 60_000).toISOString(),
  mergeStatus: 'blocked',
  kind: 'regular',
  behind: false,
  allowedActions: [],
};

const dialog = (page: Page) => page.locator('#pipeline-dialog');
const copy = (page: Page) =>
  dialog(page).getByRole('button', { name: 'Copy error details' });

async function failToLoad(page: Page) {
  let attempts = 0;
  await serveChecks(page, async () => {
    attempts++;
    return { error: 'github: GET /repos/alrayyes/forge-dashboard: Not Found' };
  });
  await page.route(/\/api\/v1\/pull-requests\/checks\?/, (route: Route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'no read of these checks is good' }),
    }),
  );
  await page.route('**/api/version', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: '16.17.0', apiVersion: 'v1' }),
    }),
  );
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([PULL])),
    }),
  );
  await page.goto('/pull-requests.html');
  await page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', PIPELINE)
    .dispatchEvent('click');
  await expect(copy(page)).toBeVisible();
  return () => attempts;
}

async function noViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

for (const width of [390, 1280]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`Copy sits beside Retry and is accessible at ${width}px, ${scheme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: scheme });
      await failToLoad(page);

      const retry = dialog(page).getByRole('button', { name: 'Retry' });
      await expect(retry).toBeVisible();
      const box = await copy(page).boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      await expect(copy(page)).toHaveText('Copy error details');
      await noViolations(page);
    });
  }
}

test('Copy puts the error and what was asked for on the clipboard', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await failToLoad(page);

  await copy(page).click();

  const text = await page.evaluate(() => navigator.clipboard.readText());
  const lines = text.split('\n');
  expect(lines[0]).toContain("Couldn't load pipeline checks");
  expect(lines.slice(1, -1)).toEqual([
    'Forge: GitHub',
    'Repository: alrayyes/forge-dashboard',
    'Pull request: #42',
    'App version: 16.17.0',
  ]);
  // The instant itself is pinned in the unit and component tests (#7470).
  expect(lines.at(-1)).toMatch(/^Time: \d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  await expect(
    dialog(page).getByRole('button', { name: 'Copied error details' }),
  ).toHaveText('Copied');
  await expect(dialog(page).getByRole('status').last()).toHaveText(
    'Copied the error details to the clipboard.',
  );
  await expect(copy(page)).toHaveText('Copy error details');
  // The pressed button keeps focus through the change.
  await expect(copy(page)).toBeFocused();
});

test('a refused clipboard selects the text instead', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('denied')) },
      configurable: true,
    });
  });
  await failToLoad(page);

  await copy(page).click();

  const box = dialog(page).getByRole('textbox', { name: 'Error details' });
  await expect(box).toBeFocused();
  await expect(box).toHaveValue(/Repository: alrayyes\/forge-dashboard/);
  expect(
    await box.evaluate(
      (el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart,
    ),
  ).toBeGreaterThan(0);
  await noViolations(page);
});

test('Retry reads again and focus is on it once the read fails again', async ({
  page,
}) => {
  const attempts = await failToLoad(page);
  const before = attempts();
  const retry = dialog(page).getByRole('button', { name: 'Retry' });
  await retry.focus();
  await retry.press('Enter');

  await expect.poll(attempts).toBeGreaterThan(before);
  await expect(
    dialog(page).getByRole('button', { name: 'Retry' }),
  ).toBeFocused();
});

test('the details dialog gets the same Copy, and Try again keeps focus', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  let reads = 0;
  await page.route('**/api/v1/pull-requests/details*', (route: Route) => {
    reads++;
    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'lookup git.example.com: no such host' }),
    });
  });
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard([PULL])),
    }),
  );
  await page.goto('/pull-requests.html');
  await page.getByRole('button', { name: /^#42 / }).click();
  const details = page.getByRole('dialog', { name: /^Pull request details/ });
  const copyIt = details.getByRole('button', { name: 'Copy error details' });
  await expect(copyIt).toBeVisible();
  expect((await copyIt.boundingBox())?.height).toBeGreaterThanOrEqual(44);

  await copyIt.click();

  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('Repository: alrayyes/forge-dashboard');
  expect(text).toContain('Pull request: #42');
  expect(text).not.toContain('git.example.com');
  await noViolations(page);

  const again = details.getByRole('button', { name: 'Try again' });
  const before = reads;
  await again.focus();
  await again.press('Enter');
  await expect.poll(() => reads).toBeGreaterThan(before);
  await expect(
    details.getByRole('button', { name: 'Try again' }),
  ).toBeFocused();
});
