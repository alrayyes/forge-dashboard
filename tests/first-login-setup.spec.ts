import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { linkedSetupFacts } from './fixtures';
import { test } from './server-fixture';

// The first-login "Set up your board" page (#4026). The page reads the facts
// from GET /api/v1/setup and decides the steps itself, so each state here is a
// stand-in answer, and the gate is the real server with no forge linked.

type Facts = typeof linkedSetupFacts;

const base: Facts = {
  ...linkedSetupFacts,
  github: {
    ...linkedSetupFacts.github,
    authorized: false,
    account: '',
    installations: [],
    repositoryCount: 0,
  },
};

async function answerWith(page: Page, facts: Facts) {
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) => route.fulfill({ json: facts }),
  );
}

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

const schemes = ['light', 'dark'] as const;

test('a board with no forge linked is sent to the setup page', async ({
  page,
}) => {
  await answerWith(page, base);
  await page.goto('/pull-requests.html');
  await page.waitForURL('**/setup');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Set up your board' }),
  ).toBeVisible();
});

// Uninstalling the App on GitHub leaves the signed-in account and no
// installation. The board treats that as GitHub not being connected: it goes
// back to setup at the install step, with no rows and no stale banner (#8407).
test('GitHub uninstalled: the board returns to setup at the install step', async ({
  page,
}) => {
  await answerWith(page, {
    ...base,
    github: {
      ...base.github,
      authorized: true,
      account: 'octo-demo',
      installations: [],
      repositoryCount: 0,
    },
  });
  await page.goto('/pull-requests.html');
  await page.waitForURL('**/setup');

  await expect(
    page.getByRole('heading', { name: 'Install the app' }),
  ).toBeVisible();
  await expect(page.getByText('Not installed')).toBeVisible();
  await expect(
    page.getByRole('link', { name: /Install on GitHub/ }),
  ).toBeVisible();
  await expect(page.getByText(/last known status/)).toHaveCount(0);
  await expectNoViolations(page);
});

test('a board with a forge linked is not sent anywhere', async ({ page }) => {
  await page.goto('/pull-requests.html');
  await expect(page).toHaveURL(/pull-requests\.html$/);
});

test('ready: Continue opens the board', async ({ page }) => {
  await answerWith(page, linkedSetupFacts);
  await page.goto('/setup');
  await expect(page.getByText('3 repositories found')).toBeVisible();
  await page.getByRole('link', { name: 'Continue' }).click();
  await page.waitForURL(/\/(index\.html)?$/);
});

test('Forgejo: Authorize sends the address and Client ID and follows the answer', async ({
  page,
}) => {
  await answerWith(page, base);
  let sent: unknown;
  await page.route(
    (url) => url.pathname === '/api/v1/connections/forgejo',
    (route) => {
      sent = route.request().postDataJSON();
      return route.fulfill({
        json: {
          authorizeUrl: `${new URL(page.url()).origin}/setup?error=access_denied`,
        },
      });
    },
  );
  await page.goto('/setup');
  await page.getByLabel('Instance address').fill('https://git.example.com');
  await page.getByLabel('Client ID').fill('demo-client');
  await page.getByRole('button', { name: 'Authorize with Forgejo' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'cancelled or denied' }),
  ).toBeVisible();
  expect(sent).toEqual({
    instanceUrl: 'https://git.example.com',
    clientId: 'demo-client',
  });
});

// Authorize deletes the Forgejo choices of another instance (#5364). Only the
// page knows when the question is asked and which answer it uses, so the
// browser tier has it; the wording and the comparison are state.test.ts.
// What a disconnect keeps, so connecting again needs no typing.
test('Forgejo: a kept address and Client ID are filled in, and the address alone links nothing', async ({
  page,
}) => {
  await answerWith(page, {
    ...base,
    forgejo: {
      ...base.forgejo,
      instanceUrl: 'https://git.example.com',
      clientId: 'client-123',
    },
  });
  await page.goto('/pull-requests.html');
  await page.waitForURL('**/setup');

  await expect(page.getByLabel('Instance address')).toHaveValue(
    'https://git.example.com',
  );
  await expect(page.getByLabel('Client ID')).toHaveValue('client-123');
  await expectNoViolations(page);
});

test('Forgejo: Authorize for another instance asks first, on the choices read at that moment, and survives a failed read', async ({
  page,
}) => {
  const stored = {
    ...base,
    forgejo: {
      ...base.forgejo,
      choices: { instanceUrl: 'https://git.example.com' },
    },
  };
  let answer: 'none' | 'stored' | 'failing' = 'none';
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) =>
      answer === 'failing'
        ? route.fulfill({ status: 500, json: {} })
        : route.fulfill({ json: answer === 'stored' ? stored : base }),
  );
  const sent: unknown[] = [];
  await page.route(
    (url) => url.pathname === '/api/v1/connections/forgejo',
    (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill({
        json: {
          authorizeUrl: `${new URL(page.url()).origin}/setup?error=access_denied`,
        },
      });
    },
  );
  // The guard against a double click is measured on the clock.
  await page.clock.install({ time: new Date() });
  await page.goto('/setup');
  await page.getByLabel('Instance address').fill('https://other.example.com');
  await page.getByLabel('Client ID').fill('demo-client');

  // Nothing was stored when the page loaded; something is by the click.
  answer = 'stored';
  const authorize = page.getByRole('button', {
    name: 'Authorize with Forgejo',
  });
  await authorize.click();
  await expect(
    page.getByText(
      'Signing in to https://other.example.com deletes your Forgejo choices for https://git.example.com',
    ),
  ).toBeVisible();
  expect(sent).toEqual([]);
  await expectNoViolations(page);

  // Cancel keeps the form and starts nothing.
  await page
    .getByRole('button', { name: 'Cancel leaving for Forgejo' })
    .click();
  await expect(authorize).toBeFocused();
  await expect(page.getByLabel('Client ID')).toHaveValue('demo-client');
  expect(sent).toEqual([]);

  // A read that fails keeps the choices last read, so it still asks.
  answer = 'failing';
  await authorize.click();
  await expect(
    page.getByRole('button', { name: 'Continue to Forgejo' }),
  ).toBeVisible();
  expect(sent).toEqual([]);
  await page.clock.fastForward(500);
  await page.getByRole('button', { name: 'Continue to Forgejo' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'cancelled or denied' }),
  ).toBeVisible();
  expect(sent).toHaveLength(1);
});

test('Forgejo: Copy puts the redirect URI on the clipboard and says so', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await answerWith(page, base);
  await page.goto('/setup');
  await page.getByRole('button', { name: 'Copy redirect URI' }).click();
  // Visible, and in a live region so a screen reader hears it.
  await expect(
    page.getByRole('status').filter({ hasText: 'Copied' }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    linkedSetupFacts.forgejo.redirectUri,
  );
});

// Each state the sweep above does not reach gets its own scan, once per
// scheme at the phone width.
const extraStates: Record<string, (page: Page) => Promise<void>> = {
  'the Copied state': async (page) => {
    await page
      .context()
      .grantPermissions(['clipboard-read', 'clipboard-write']);
    await answerWith(page, base);
    await page.goto('/setup');
    await page.getByRole('button', { name: 'Copy redirect URI' }).click();
    await page.getByRole('status').filter({ hasText: 'Copied' }).waitFor();
  },
};

for (const [name, reach] of Object.entries(extraStates)) {
  for (const scheme of schemes) {
    test(`${name}, ${scheme}, has no accessibility violations`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 900 });
      await page.emulateMedia({ colorScheme: scheme });
      await reach(page);
      await expectNoViolations(page);
    });
  }
}

test.describe('Settings on a board with no GitHub App (#5988)', () => {
  const noApp: Facts = {
    ...base,
    github: { ...base.github, configured: false },
  };

  test('a new board opens Settings and can create the App', async ({
    page,
  }) => {
    await answerWith(page, noApp);
    await page.goto('/settings.html#connections');
    await expect(
      page.getByRole('button', { name: 'Create a GitHub App' }),
    ).toBeVisible();
    await expect(page).toHaveURL(/settings\.html#connections$/);
    await expectNoViolations(page);
  });

  test('once the App is saved, Settings goes to setup to authorize', async ({
    page,
  }) => {
    await answerWith(page, noApp);
    await page.goto('/settings.html#connections');
    await expect(
      page.getByRole('button', { name: 'Create a GitHub App' }),
    ).toBeVisible();
    await answerWith(page, base);
    await page.goto('/settings.html');
    await page.waitForURL('**/setup');
    await expect(
      page.getByRole('button', { name: 'Authorize with GitHub' }),
    ).toBeVisible();
    await expectNoViolations(page);
  });

  test('the setup page offers to create the App in its first step', async ({
    page,
  }) => {
    await answerWith(page, noApp);
    await page.goto('/setup');
    await expect(
      page.getByRole('heading', { name: 'Set up the GitHub App' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Create a GitHub App' }),
    ).toBeVisible();
    await expectNoViolations(page);
  });
});

// The real server, no stand-in for /api/v1/setup: the shared fixture answers
// "linked" for every other spec, which would hide a broken gate, so these let
// the request through to the test server (nothing linked, nothing saved).
test.describe('the gate against the real server', () => {
  async function realSetup(page: Page) {
    await page.route(
      (url) => url.pathname === '/api/v1/setup',
      (route) => route.continue(),
    );
  }

  test('a board with nothing linked and nothing saved is sent to setup', async ({
    page,
  }) => {
    await realSetup(page);
    await page.goto('/pull-requests.html');
    await page.waitForURL('**/setup');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Set up your board' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Continue' }),
    ).toHaveAttribute('aria-disabled', 'true');
  });
});
