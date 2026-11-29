import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { linkedSetupFacts } from './fixtures';
import { test } from './server-fixture';

// Connecting a forge from Settings -> Connections (#3951). What each card says
// and sends is web/src/lib/features/connections/; what only a browser can show
// is here: the app layout's gate, the real page around the cards, and the way
// back through /setup after a GitHub App install.

const notAuthorized = {
  ...linkedSetupFacts,
  github: {
    ...linkedSetupFacts.github,
    authorized: false,
    account: '',
    installations: [],
    repositoryCount: 0,
  },
};

const notInstalled = {
  ...notAuthorized,
  github: { ...notAuthorized.github, authorized: true, account: 'octo-demo' },
};

async function answerSetup(page: Page, facts: typeof linkedSetupFacts) {
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) => route.fulfill({ json: facts }),
  );
}

// The test server has no GitHub App and no connection, so what the server says
// about those is laid over its own settings answer.
async function answerSettings(page: Page, over: Record<string, unknown>) {
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      await route.fulfill({
        json: { ...(await response.json()), ...over },
      });
    },
  );
}

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

const card = (page: Page, forge: 'GitHub' | 'Forgejo') =>
  page.locator('.card').filter({
    has: page.getByRole('heading', { level: 2, name: forge, exact: true }),
  });

for (const [width, scheme] of [
  [390, 'light'],
  [1280, 'dark'],
] as const) {
  test(`a failed sign-in with nothing linked stays on Settings and connecting returns there, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    // The real setup answer, nothing linked, which sends other pages away.
    await page.route(
      (url) => url.pathname === '/api/v1/setup',
      (route) => route.continue(),
    );
    await answerSettings(page, { githubOAuthConfigured: true });
    let sent: unknown;
    await page.route(
      (url) => url.pathname === '/api/v1/connections/github',
      (route) => {
        sent = route.request().postDataJSON();
        return route.fulfill({
          json: {
            authorizeUrl: `${new URL(page.url()).origin}/settings.html?error=access_denied&forge=github#connections`,
          },
        });
      },
    );

    await page.goto(
      '/settings.html?error=access_denied&forge=forgejo#connections',
    );
    await expect(card(page, 'Forgejo').getByRole('alert')).toContainText(
      'cancelled or denied',
    );
    await expect(page).toHaveURL(/\/settings\.html#connections$/);
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/\/settings\.html/);
    await expectNoViolations(page);

    await page.getByRole('button', { name: 'Connect GitHub' }).click();
    await expect(card(page, 'GitHub').getByRole('alert')).toContainText(
      'cancelled or denied',
    );
    expect(sent).toEqual({ returnTo: 'settings' });
  });
}

test('an app install started on Settings comes back to Settings from /setup', async ({
  page,
}) => {
  await answerSetup(page, notInstalled);
  await answerSettings(page, {
    githubOAuthConfigured: true,
    githubOAuthConnected: true,
    githubLogin: 'octo-demo',
  });
  // Stands in for GitHub, which sends a finished or requested install to the
  // App's one Setup URL.
  await page.route(notInstalled.github.installUrl, (route) =>
    route.fulfill({
      status: 302,
      headers: {
        location: `${new URL(page.url()).origin}/setup?install=requested`,
      },
    }),
  );
  await page.goto('/settings.html#connections');
  await page.getByRole('link', { name: 'Install the app' }).click();

  await expect(
    page.getByText('Waiting for an organization owner to approve the install.'),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/settings\.html#connections$/);
  await expectNoViolations(page);

  // The note is spent: /setup now shows itself.
  await page.goto('/setup');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Set up your board' }),
  ).toBeVisible();
});

test('signing in again to a connected Forgejo goes there and back, its address fixed', async ({
  page,
}) => {
  let sent: unknown;
  await page.route(
    (url) => url.pathname === '/api/v1/connections/forgejo',
    (route) => {
      sent = route.request().postDataJSON();
      return route.fulfill({
        json: {
          authorizeUrl: `${new URL(page.url()).origin}/settings.html?error=access_denied&forge=forgejo#connections`,
        },
      });
    },
  );
  await answerSettings(page, {
    forgejoOAuthConnected: true,
    forgejoUsername: 'octo-demo',
    forgejoUrl: 'https://git.example.com',
  });
  await page.goto('/settings.html#connections');

  await expect(
    page.getByText('Connected as octo-demo on git.example.com'),
  ).toBeVisible();
  const address = page.getByRole('textbox', { name: 'Instance URL' });
  await expect(address).toHaveValue('https://git.example.com');
  await expect(address).not.toBeEditable();
  await expect(address).toBeEnabled();
  await expectNoViolations(page);

  // Cancelled at the forge: the connection that was there is still shown.
  await page.getByRole('button', { name: 'Sign in again to Forgejo' }).click();
  await expect(card(page, 'Forgejo').getByRole('alert')).toContainText(
    'cancelled or denied',
  );
  await expect(
    page.getByText('Connected as octo-demo on git.example.com'),
  ).toBeVisible();
  expect(sent).toEqual({
    instanceUrl: 'https://git.example.com',
    returnTo: 'settings',
  });
  await expectNoViolations(page);
});

// Disconnecting, as far as only a browser can show it: the real server forgets
// the connection and the form around the card follows, and the last one goes to
// /setup with the revocation warning, kept across the page load.
test('disconnecting empties the form, and the last forge opens /setup with the warning', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.clock.install();
  const saved = await page.request.put('/api/v1/settings', {
    data: {
      forgejoUrl: 'https://git.example.com',
      forgejoUsername: 'octo-demo',
      forgejoToken: 'not-a-real-token',
    },
  });
  expect(saved.ok()).toBe(true);

  // GitHub is stood in for: it cannot confirm the revocation.
  let github = true;
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          githubOAuthConfigured: true,
          githubOAuthConnected: github,
          githubLogin: github ? 'octo-demo' : '',
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) =>
      route.fulfill({ json: github ? linkedSetupFacts : notAuthorized }),
  );
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github',
    async (route) => {
      await held;
      github = false;
      await route.fulfill({ json: { revoked: false } });
    },
  );
  const disconnect = async (forge: 'GitHub' | 'Forgejo') => {
    await page
      .getByRole('button', { name: `Disconnect from ${forge}`, exact: true })
      .click();
    const confirm = page.getByRole('button', {
      name: `Confirm disconnect from ${forge}`,
    });
    await expect(confirm).toBeFocused();
    await expectNoViolations(page);
    await page.clock.runFor(500);
    await confirm.click();
  };

  await page.goto('/settings.html#connections');
  const address = page.getByRole('textbox', { name: 'Instance URL' });
  await expect(address).toHaveValue('https://git.example.com');
  await disconnect('Forgejo');

  await expect(card(page, 'Forgejo').getByText('Not connected.')).toBeFocused();
  await expect(address).toHaveValue('');
  await expect(page.locator('#forgejo-username')).toHaveValue('');
  await expect(page).toHaveURL(/\/settings\.html/);

  // A Save now must not put anything back, and one made while a disconnect is
  // still running is held off.
  const save = page.locator('#save-connections-button');
  await save.click();
  await expect(page.locator('#connections-status')).toHaveText('Saved.');
  const after = await (await page.request.get('/api/v1/settings')).json();
  expect(after).toMatchObject({
    forgejoUrl: '',
    forgejoUsername: '',
    forgejoTokenSet: false,
  });

  await disconnect('GitHub');
  await save.click();
  await expect(page.locator('#connections-status')).toHaveText(
    'Wait for the disconnect to finish, then save.',
  );
  release();

  await expect(page).toHaveURL(/\/setup$/);
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'GitHub did not confirm the revocation.' }),
  ).toBeVisible();
  await expectNoViolations(page);
});

// The same warning inside the Settings card, where its colours sit on the
// page's own CSS, which no component test has.
test('with something else still saved, the revocation warning stays on the card', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.clock.install();
  let github = true;
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          githubOAuthConnected: github,
          githubLogin: github ? 'octo-demo' : '',
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github',
    (route) => {
      github = false;
      return route.fulfill({ json: { revoked: false } });
    },
  );

  await page.goto('/settings.html#connections');
  await page
    .getByRole('button', { name: 'Disconnect from GitHub', exact: true })
    .click();
  await page.clock.runFor(500);
  await page
    .getByRole('button', { name: 'Confirm disconnect from GitHub' })
    .click();

  await expect(card(page, 'GitHub').getByRole('status').first()).toContainText(
    'GitHub did not confirm the revocation.',
  );
  await expect(page).toHaveURL(/\/settings\.html/);
  await expectNoViolations(page);
});

// The cards' spacing comes from the Settings page's own CSS, and keeping or
// moving focus across a retry from how the page loads the setup details.
for (const width of [390, 1280]) {
  test(`the sign-in controls keep apart and a retry keeps focus, ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await answerSettings(page, { githubOAuthConfigured: true });
    let broken = true;
    await page.route(
      (url) => url.pathname === '/api/v1/setup',
      (route) =>
        broken
          ? route.fulfill({ status: 500, json: {} })
          : route.fulfill({ json: notAuthorized }),
    );
    await page.goto('/settings.html#connections');

    const gap = async (above: Locator, below: Locator) => {
      const a = await above.boundingBox();
      const b = await below.boundingBox();
      return (b?.y ?? 0) - ((a?.y ?? 0) + (a?.height ?? 0));
    };
    const github = card(page, 'GitHub');
    const forgejo = card(page, 'Forgejo');
    const retry = (forge: string) =>
      page.getByRole('button', { name: `Try again: ${forge} setup details` });
    const connect = forgejo.getByRole('button', { name: 'Connect Forgejo' });
    await expect(retry('GitHub')).toBeVisible();

    expect
      .soft(await gap(forgejo.getByLabel('Client ID'), connect), 'Client ID')
      .toBeGreaterThanOrEqual(12);
    expect
      .soft(
        await gap(
          retry('GitHub'),
          github.getByRole('button', { name: 'Connect GitHub' }),
        ),
        'GitHub retry',
      )
      .toBeGreaterThanOrEqual(12);
    expect
      .soft(
        await gap(
          retry('Forgejo'),
          forgejo.getByText('Instance address', { exact: true }),
        ),
        'Forgejo retry',
      )
      .toBeGreaterThanOrEqual(12);

    // Still failing: the button stays, and so does focus.
    await retry('GitHub').focus();
    const again = page.waitForResponse((r) =>
      r.url().endsWith('/api/v1/setup'),
    );
    await page.keyboard.press('Enter');
    await again;
    await expect(retry('GitHub')).toBeFocused();

    broken = false;
    await page.keyboard.press('Enter');
    await expect(retry('GitHub')).toBeHidden();
    await expect(github.getByText('Not connected.')).toBeFocused();
  });
}

test('any dashboard page drops a note an install left behind', async ({
  page,
}) => {
  const KEY = 'settings-github-install';
  const note = () => page.evaluate((k) => sessionStorage.getItem(k), KEY);
  const leave = () =>
    page.evaluate((k) => sessionStorage.setItem(k, String(Date.now())), KEY);
  // Planted on an answer that runs no script, so only the page under test can
  // drop it: an earlier page could still be mounting when the note is left.
  await page.goto('/changelog.json');
  await leave();

  await page.goto('/');
  await expect.poll(note).toBeNull();

  // Back may restore a page as it was left, without mounting it again.
  await leave();
  await page.evaluate(() =>
    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true }),
    ),
  );
  expect(await note()).toBeNull();
});
