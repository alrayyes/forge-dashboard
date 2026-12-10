import { expect, type Page } from '@playwright/test';
import { test } from './server-fixture';
import { settingsBody } from './settings-body-helper';

// The server removes a GitHub App installation only when a Save names it in
// previousGithubAppInstallationId and sends another ID, so the form has to say
// which one it showed as saved.
// https://github.com/alrayyes/forge-dashboard/issues/5370

const saved = settingsBody({
  githubUsername: '',
  githubTokenSet: false,
  githubAppInstallationId: 100,
  githubAppConfigured: true,
  forgejoUrl: '',
  forgejoUsername: '',
  forgejoTokenSet: false,
  renovateRebaseLabel: '',
  renovateAuthors: [],
  theme: '',
  hideDependencyDashboard: false,
  ignoredTitles: [],
  ignoredTitleCounts: [],
});

async function saveAfterTyping(page: Page, typed: string) {
  let sent: Record<string, unknown> | undefined;
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    (route) => {
      if (route.request().method() === 'PUT')
        sent = route.request().postDataJSON();
      return route.fulfill({ json: saved });
    },
  );
  await page.goto('/settings.html#connections');
  const field = page.locator('input[name="githubAppInstallationId"]');
  await expect(field).toHaveValue('100');
  await field.fill(typed);
  // The Save button shows once a field has changed.
  await page.locator('#github-username').fill('someone');
  await page.click('#save-connections-button');
  await expect.poll(() => sent).toBeDefined();
  return sent;
}

for (const [name, typed, id] of [
  ['cleared', '', 0],
  ['typed over', '42', 42],
  ['left alone', '100', 100],
] as const) {
  test(`a Save with the installation ID ${name} names the one that was saved`, async ({
    page,
  }) => {
    const sent = await saveAfterTyping(page, typed);

    expect(sent?.githubAppInstallationId).toBe(id);
    expect(sent?.previousGithubAppInstallationId).toBe(100);
  });
}

// The field can hold something typed while the server's answer was on its way.
// The installation in that answer was never shown, so it mustn't be named.
test('an ID typed while a Save runs names the one the field showed', async ({
  page,
}) => {
  const sent: Record<string, unknown>[] = [];
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      if (route.request().method() !== 'PUT')
        return route.fulfill({ json: saved });
      sent.push(route.request().postDataJSON());
      await held;
      // Another installation was saved in front meanwhile.
      return route.fulfill({
        json: { ...saved, githubAppInstallationId: 200 },
      });
    },
  );
  await page.goto('/settings.html#connections');
  const field = page.locator('input[name="githubAppInstallationId"]');
  await expect(field).toHaveValue('100');
  await page.locator('#github-username').fill('someone');
  await page.click('#save-connections-button');
  await expect.poll(() => sent.length).toBe(1);
  await field.fill('42');
  release();
  await expect(page.locator('#connections-status')).toHaveText('Saved.');
  await expect(field).toHaveValue('42');
  await page.locator('#github-username').fill('someone else');
  await page.click('#save-connections-button');
  await expect.poll(() => sent.length).toBe(2);

  expect(sent[1]?.previousGithubAppInstallationId).toBe(100);
});

// A sign-in's installation can be saved while the page is open. Once the field
// shows it, it is the one a Save may remove.
test('an ID that a later read put in the field is the one a Save names', async ({
  page,
}) => {
  let installationId = 0;
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  // The page reads the settings again once the setup facts answer.
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    async (route) => {
      await held;
      await route.continue();
    },
  );
  let sent: Record<string, unknown> | undefined;
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    (route) => {
      if (route.request().method() === 'PUT')
        sent = route.request().postDataJSON();
      return route.fulfill({
        json: { ...saved, githubAppInstallationId: installationId },
      });
    },
  );
  await page.goto('/settings.html#connections');
  const field = page.locator('input[name="githubAppInstallationId"]');
  await expect(field).toBeEnabled();
  await expect(field).toHaveValue('');
  installationId = 100;
  release();
  await expect(field).toHaveValue('100');
  await field.fill('');
  await page.click('#save-connections-button');
  await expect.poll(() => sent).toBeDefined();

  expect(sent?.previousGithubAppInstallationId).toBe(100);
});

test('an ID typed over one a running Save sent names the sent one', async ({
  page,
}) => {
  const sent: Record<string, unknown>[] = [];
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      if (route.request().method() !== 'PUT')
        return route.fulfill({ json: saved });
      sent.push(route.request().postDataJSON());
      await held;
      return route.fulfill({
        json: { ...saved, githubAppInstallationId: 42 },
      });
    },
  );
  await page.goto('/settings.html#connections');
  const field = page.locator('input[name="githubAppInstallationId"]');
  await expect(field).toHaveValue('100');
  await field.fill('42');
  await page.click('#save-connections-button');
  await expect.poll(() => sent.length).toBe(1);
  await field.fill('43');
  release();
  await expect(page.locator('#connections-status')).toHaveText('Saved.');
  await expect(field).toHaveValue('43');
  await page.click('#save-connections-button');
  await expect.poll(() => sent.length).toBe(2);

  expect(sent[1]?.previousGithubAppInstallationId).toBe(42);
});
