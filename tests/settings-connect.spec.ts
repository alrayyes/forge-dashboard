import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { linkedSetupFacts } from './fixtures';
import { test } from './server-fixture';

// Connecting a forge from Settings -> Connections (#3951). What each card says
// and sends is web/src/lib/features/connections/; what only a browser can show
// is here: the app layout's gate, the real page around the cards, and the way
// back through /setup after a GitHub App install.

// Most tests here read the real response in a route handler, and a test can
// end while one is still reading. Wait for the handlers before the page closes,
// or the read fails with "Response has been disposed" (#5616).
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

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

// The step list, its warning and the install button are drawn at #7358's
// widths: the all-suspended and not-connected cards are asserted in component
// tests (install-steps, connections), which need no real page; this one pins
// what only the real page shows, its width, theme and layout.
for (const [width, scheme] of [
  [390, 'dark'],
  [768, 'light'],
] as const) {
  test(`the next step on a card without the app installed fits and passes axe, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await answerSetup(page, notInstalled);
    await answerSettings(page, {
      githubOAuthConfigured: true,
      githubOAuthConnected: true,
      githubLogin: 'octo-demo',
    });

    await page.goto('/settings.html#connections');
    const github = card(page, 'GitHub');
    await expect(
      github.getByRole('list', { name: 'Setup, step 3 of 3' }),
    ).toBeVisible();
    const install = github.getByRole('link', {
      name: 'Install the app on GitHub',
    });
    await expect(install).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectNoViolations(page);

    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    if (width !== 390) return;
    // The install link is the one solid button and fills the card. Sign in
    // again and Disconnect share a row, each at least 44px high, which the
    // connected cards already pin in a component test.
    const box = await install.evaluate((el) => ({
      height: el.getBoundingClientRect().height,
      width: el.getBoundingClientRect().width,
      room: (el.parentElement as HTMLElement).getBoundingClientRect().width,
    }));
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(box.room - 1);
    for (const name of ['Sign in again', 'Disconnect']) {
      const height = await github
        .getByRole('button', { name })
        .evaluate((el) => el.getBoundingClientRect().height);
      expect(height).toBeGreaterThanOrEqual(44);
    }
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

  const notice = page.getByText(
    'Waiting for an organization owner to approve the install. After they approve it, press Check again.',
  );
  await expect(notice).toBeVisible();
  await expect(page).toHaveURL(/\/settings\.html#connections$/);
  await expectNoViolations(page);

  // The owner approves, and Check again finds the installation (#4585).
  await answerSetup(page, {
    ...notInstalled,
    github: {
      ...notInstalled.github,
      installations: [
        { id: 101, accountLogin: 'octo-org', saved: true, suspended: false },
      ],
    },
  });
  await card(page, 'GitHub')
    .getByRole('button', { name: 'Check again' })
    .click();
  await expect(card(page, 'GitHub').getByText('octo-org')).toBeVisible();
  await expect(notice).toBeHidden();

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
    forgejoLogin: 'octo-demo',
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

test('a sign-in asks before it discards unsaved edits, and saving them ends the asking, 320px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  let starts = 0;
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github',
    (route) => {
      starts += 1;
      return route.fulfill({
        json: {
          authorizeUrl: `${new URL(page.url()).origin}/settings.html?error=access_denied&forge=github#connections`,
        },
      });
    },
  );
  // Laid over the answer to the Save as well, or the card loses its button.
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        json: { ...(await response.json()), githubOAuthConfigured: true },
      });
    },
  );
  await page.goto('/settings.html#behaviour');
  // The label saves as the click blurs it; a pattern not yet added is the
  // Behaviour edit that is still unsaved.
  const pattern = page.locator('#ignored-pattern');
  await pattern.fill('^Weekly');
  await page.goto('/settings.html#connections');

  const connect = page.getByRole('button', { name: 'Connect GitHub' });
  await connect.click();
  const warning = card(page, 'GitHub').getByText(
    'discards your unsaved changes in Behaviour.',
  );
  await expect(warning).toBeVisible();
  await expectNoViolations(page);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(320);

  await page.getByRole('button', { name: 'Cancel leaving for GitHub' }).click();
  await expect(connect).toBeFocused();
  expect(starts).toBe(0);
  await page.goto('/settings.html#behaviour');
  await expect(pattern).toHaveValue('^Weekly');

  await page.locator('#ignored-pattern-field button').click();
  await expect(page.locator('#issues-status')).toHaveText('Saved.');
  await page.goto('/settings.html#connections');
  await connect.click();
  await expect(card(page, 'GitHub').getByRole('alert')).toContainText(
    'cancelled or denied',
  );
  expect(starts).toBe(1);
});

// Saving another Forgejo instance deletes its choices (#5364). Save and the
// page's own read of /api/v1/setup meet only in the real page.
test('Save asks before another Forgejo instance deletes its choices: Cancel sends nothing, confirming saves', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await answerSetup(page, {
    ...linkedSetupFacts,
    forgejo: {
      ...linkedSetupFacts.forgejo,
      choices: { instanceUrl: 'https://git.example.com' },
    },
  });
  const puts: unknown[] = [];
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    (route) => {
      if (route.request().method() === 'PUT')
        puts.push(route.request().postDataJSON());
      return route.continue();
    },
  );
  // The guard against a double click is measured on the clock.
  await page.clock.install({ time: new Date() });
  await page.goto('/settings.html#connections');
  const address = page.locator('#forgejo-url');
  await address.fill('https://other.example.com');
  const save = page.locator('#save-connections-button');
  await save.click();

  await expect(
    page.getByText(
      'Saving https://other.example.com deletes your Forgejo choices for https://git.example.com',
    ),
  ).toBeVisible();
  expect(puts).toEqual([]);
  await expectNoViolations(page);

  await page.getByRole('button', { name: 'Cancel saving' }).click();
  await expect(save).toBeFocused();
  await expect(address).toHaveValue('https://other.example.com');
  expect(puts).toEqual([]);

  // The same instance, spelled another way, asks nothing.
  // Each wait is on the PUT's own answer, since an earlier Saved still shows.
  const saved = () =>
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/v1/settings' &&
        r.request().method() === 'PUT',
    );
  await address.fill('HTTPS://Git.Example.com:443/');
  const first = saved();
  await save.click();
  await first;
  expect(puts).toHaveLength(1);

  await address.fill('https://other.example.com');
  await save.click();
  const confirm = page.getByRole('button', {
    name: 'Save and delete the choices',
  });
  await expect(confirm).toBeVisible();
  await page.clock.fastForward(500);
  const second = saved();
  await confirm.click();
  await second;
  expect(puts).toHaveLength(2);
});

// What the page counts as saved: only a browser has the real page around the
// cards, so what a load, a Save or a disconnect leaves unsaved is seen here.

// GitHub sign-in is set up, and starting one comes straight back.
async function answerSignIn(page: Page) {
  const sent: unknown[] = [];
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github',
    (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      sent.push(route.request().postDataJSON());
      return route.fulfill({
        json: {
          authorizeUrl: `${new URL(page.url()).origin}/settings.html?error=access_denied&forge=github#connections`,
        },
      });
    },
  );
  return sent;
}

// Holds the answers to one method of the settings until released, and offers
// the GitHub sign-in on all of them.
async function holdSettings(
  page: Page,
  method: 'GET' | 'PUT',
  over: Record<string, unknown> = {},
) {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const asked: string[] = [];
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      if (route.request().method() === method) {
        asked.push(method);
        await held;
      }
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          githubOAuthConfigured: true,
          ...over,
        },
      });
    },
  );
  return { asked, release: () => release() };
}

const discards = (page: Page, what: string) =>
  card(page, 'GitHub').getByText(`discards your unsaved changes in ${what}.`);

test('something typed while the settings load still counts as unsaved', async ({
  page,
}) => {
  const sent = await answerSignIn(page);
  const settings = await holdSettings(page, 'GET');
  await page.goto('/settings.html#behaviour');
  // Filled in by the page's own script, so typing from here on is kept.
  await expect(page.locator('#mcp-url')).toHaveValue(/^http/);
  await page.locator('#ignored-pattern').fill('^Weekly');
  settings.release();

  await page.goto('/settings.html#connections');
  await page.getByRole('button', { name: 'Connect GitHub' }).click();

  await expect(discards(page, 'Behaviour')).toBeVisible();
  expect(sent).toEqual([]);
});

test('only what a save sent counts as saved, not what was typed while it ran', async ({
  page,
}) => {
  const sent = await answerSignIn(page);
  const settings = await holdSettings(page, 'PUT');
  await page.goto('/settings.html#behaviour');
  const pattern = page.locator('#ignored-pattern');
  const add = page.locator('#ignored-pattern-field button');
  await expect(add).toBeEnabled();
  await pattern.fill('^Weekly');
  await add.click();
  await expect.poll(() => settings.asked.length).toBe(1);
  await pattern.fill('^Other');
  settings.release();
  await expect(page.locator('#issues-status')).toHaveText('Saved.');
  await expect(pattern).toHaveValue('^Other');

  await page.goto('/settings.html#connections');
  const connect = page.getByRole('button', { name: 'Connect GitHub' });
  await connect.click();
  await expect(discards(page, 'Behaviour')).toBeVisible();
  expect(sent).toEqual([]);
  await page.getByRole('button', { name: 'Cancel leaving for GitHub' }).click();

  // Added, so saved: nothing left to discard.
  await page.goto('/settings.html#behaviour');
  await add.click();
  await expect(page.locator('#issues-status')).toHaveText('Saved.');
  await page.goto('/settings.html#connections');
  await connect.click();
  await expect.poll(() => sent.length).toBe(1);
});

// The rule is except-typed.test.ts. Only the real page shows that every field
// a Save's answer can write goes through it.
test('what is typed while a Save runs stays, and counts as unsaved', async ({
  page,
}) => {
  await answerSignIn(page);
  const settings = await holdSettings(page, 'PUT', {});
  await page.goto('/settings.html#connections');
  const address = page.locator('#forgejo-url');
  await expect(page.locator('#renovate-rebase-label')).toBeEnabled();
  // Trimmed by the server, so its answer differs from what the field holds.
  await address.fill('https://git.example.com ');
  await page.locator('#save-connections-button').click();
  await expect.poll(() => settings.asked.length).toBe(1);

  await address.fill('https://git.example.org');
  settings.release();
  await expect(page.locator('#connections-status')).toContainText('Saved');

  await expect(address).toHaveValue('https://git.example.org');
  await page.getByRole('button', { name: 'Connect GitHub' }).click();
  await expect(discards(page, 'Connections')).toBeVisible();
});

// The same Save's answer is what the form follows. The test server can't be
// made to drop a value during a Save, so that answer is laid over.
test('a value the server removed during a Save leaves the form', async ({
  page,
}) => {
  const saved = await page.request.put('/api/v1/settings', {
    data: {
      forgejoUrl: 'https://git.example.com',
    },
  });
  expect(saved.ok()).toBe(true);
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      if (route.request().method() !== 'PUT') return route.continue();
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          forgejoUrl: '',
        },
      });
    },
  );
  await page.goto('/settings.html#connections');
  const address = page.locator('#forgejo-url');
  await expect(address).toHaveValue('https://git.example.com');
  await address.fill('https://git.example.org');
  await page.locator('#save-connections-button').click();
  await expect(page.locator('#connections-status')).toHaveText('Saved.');

  await expect(address).toHaveValue('');
});

test('a disconnect leaves nothing unsaved behind', async ({ page }) => {
  await page.clock.install();
  const forgejo = await linkForgejo(page);
  const sent = await answerSignIn(page);
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          githubOAuthConfigured: true,
          forgejoOAuthConnected: forgejo.linked,
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) =>
      route.fulfill({
        json: {
          ...linkedSetupFacts,
          forgejo: { ...linkedSetupFacts.forgejo, clientId: 'client-123' },
        },
      }),
  );
  await page.goto('/settings.html#connections');
  await disconnect(page, 'Forgejo');
  // What the disconnect kept is filled in, and none of it counts as typed.
  await expect(card(page, 'Forgejo').getByLabel('Client ID')).toHaveValue(
    'client-123',
  );
  await expect(card(page, 'Forgejo').getByText('Not connected.')).toBeVisible();

  await page.getByRole('button', { name: 'Connect GitHub' }).click();

  await expect.poll(() => sent.length).toBe(1);
});

test('a GitHub sign-in asks before it drops what is typed for Forgejo, 390px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const sent = await answerSignIn(page);
  await answerSettings(page, { githubOAuthConfigured: true });
  await page.goto('/settings.html#connections');
  await card(page, 'Forgejo')
    .getByRole('textbox', { name: 'Client ID' })
    .fill('client-123');

  await page.getByRole('button', { name: 'Connect GitHub' }).click();

  await expect(
    card(page, 'GitHub').getByText(
      'discards what you typed in the Forgejo sign-in fields.',
    ),
  ).toBeVisible();
  await expectNoViolations(page);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  expect(sent).toEqual([]);
});

// The address is the one Connections field left, and it is read-only while an
// account is linked, so a spec that needs an edit with a link in place sets it
// through the DOM, as the form would see a value it was handed.
async function typeAddress(page: Page, value: string) {
  await page.locator('#forgejo-url').evaluate((input: HTMLInputElement, v) => {
    input.value = v;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

async function seedForgejo(page: Page) {
  const saved = await page.request.put('/api/v1/settings', {
    data: {
      forgejoUrl: 'https://git.example.com',
    },
  });
  expect(saved.ok()).toBe(true);
}

// The test server has no Forgejo sign-in, so a linked account is laid over the
// address it really holds, until the page disconnects it for real. A spec with
// its own route for the settings has to lay `linked` over that answer too.
async function linkForgejo(page: Page) {
  await seedForgejo(page);
  const forgejo = { linked: true };
  await page.route(
    (url) => url.pathname === '/api/v1/connections/forgejo',
    (route) => {
      if (route.request().method() === 'DELETE') forgejo.linked = false;
      return route.continue();
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          forgejoOAuthConnected: forgejo.linked,
        },
      });
    },
  );
  return forgejo;
}

// The fixture answers "linked"; this lets the gate see the server's own answer,
// so a board with nothing left goes to /setup. The test server has no GitHub
// App, and a board with none keeps Settings open (#5988), so one is laid over
// the answer: these specs are about a board with an App configured.
async function realSetupAnswer(
  page: Page,
  forgejo: { linked: boolean },
  authorized = () => false,
) {
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    async (route) => {
      const response = await route.fetch();
      const facts = await response.json();
      await route.fulfill({
        json: {
          ...facts,
          github: {
            ...facts.github,
            configured: true,
            authorized: authorized(),
          },
          forgejo: { ...facts.forgejo, linked: forgejo.linked },
        },
      });
    },
  );
}

// Past the guard against a double click, so the clock has to be installed.
async function disconnect(page: Page, forge: 'GitHub' | 'Forgejo') {
  await page
    .getByRole('button', { name: `Disconnect from ${forge}`, exact: true })
    .click();
  await page.clock.runFor(500);
  await page
    .getByRole('button', { name: `Confirm disconnect from ${forge}` })
    .click();
}

const revokeWarning = (page: Page) =>
  page
    .getByRole('status')
    .filter({ hasText: 'GitHub did not confirm the revocation.' });

// Disconnecting, as far as only a browser can show it: the real server forgets
// the connection and the form around the card follows, and the last one goes to
// /setup with the revocation warning, kept across the page load.
test('disconnecting keeps the address, and the last forge opens /setup with the warning', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.clock.install();
  const forgejo = await linkForgejo(page);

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
          forgejoOAuthConnected: forgejo.linked,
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
  // Kept, so connecting again needs no typing.
  await expect(address).toHaveValue('https://git.example.com');
  await expect(
    page.getByRole('button', { name: 'Disconnect from Forgejo' }),
  ).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\.html/);

  // Nothing is left to save, so nothing can be put back, and a Save made while
  // a disconnect is still running is held off.
  const save = page.locator('#save-connections-button');
  await expect(page.locator('#connections-save-bar')).toHaveCount(0);
  const after = await (await page.request.get('/api/v1/settings')).json();
  expect(after).toMatchObject({
    forgejoUrl: 'https://git.example.com',
  });

  await disconnect('GitHub');
  await page.locator('#forgejo-url').fill('https://typed.example.com');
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
// page's own CSS, which no component test has. The page remembers it until the
// other forge, now the last, is gone too.
test('the revocation warning stays on the card, then goes to /setup with the last forge', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.clock.install();
  const forgejo = await linkForgejo(page);
  await realSetupAnswer(page, forgejo);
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
          forgejoOAuthConnected: forgejo.linked,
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
  await disconnect(page, 'GitHub');

  await expect(
    card(page, 'GitHub').getByRole('status').filter({ hasText: /\S/ }).first(),
  ).toContainText('GitHub did not confirm the revocation.');
  await expect(page).toHaveURL(/\/settings\.html/);
  await expectNoViolations(page);

  await disconnect(page, 'Forgejo');
  await expect(page).toHaveURL(/\/setup$/);
  await expect(revokeWarning(page)).toBeVisible();
});

test('a confirmed disconnect of the last forge opens /setup without a warning', async ({
  page,
}) => {
  await page.clock.install();
  const forgejo = await linkForgejo(page);
  await realSetupAnswer(page, forgejo);
  await page.goto('/settings.html#connections');
  await disconnect(page, 'Forgejo');

  await expect(
    page.getByRole('heading', { level: 1, name: 'Set up your board' }),
  ).toBeVisible();
  await expect(revokeWarning(page)).toHaveCount(0);
});

// Without storage the warning cannot be carried to /setup. Also what the page
// says about saved credentials, which sits outside the cards.
test('with storage blocked the page stays on Settings and shows nothing as saved', async ({
  page,
}) => {
  await page.clock.install();
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('blocked', 'SecurityError');
    };
  });
  const forgejo = await linkForgejo(page);
  let github = true;
  // Signed in to GitHub, so it is still there once Forgejo is gone.
  await realSetupAnswer(page, forgejo, () => github);
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      const response = await route.fetch();
      const real = await response.json();
      await route.fulfill({
        json: {
          ...real,
          githubOAuthConnected: github,
          githubAppConfigured: github,
          forgejoOAuthConnected: forgejo.linked,
          forgejoSkippedAvatarHosts: forgejo.linked
            ? ['avatars.example.com']
            : [],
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

  const forgejoSaved = [page.locator('#forgejo-avatar-skipped')];
  for (const shown of forgejoSaved) await expect(shown).toBeVisible();
  await disconnect(page, 'Forgejo');
  for (const shown of forgejoSaved) await expect(shown).toBeHidden();

  await disconnect(page, 'GitHub');

  await expect(card(page, 'GitHub').getByText('Not connected.')).toBeFocused();
  await expect(revokeWarning(page)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveURL(/\/settings\.html/);
});

// A disconnect that seemed to fail may still happen: Save must not put the
// connection back, nor throw away what was typed meanwhile.
test('after a lost answer, Save waits until it knows what is still saved', async ({
  page,
}) => {
  await page.clock.install();
  const forgejo = await linkForgejo(page);
  let linked = true;
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) =>
      route.fulfill({ json: linked ? linkedSetupFacts : notAuthorized }),
  );
  let offline = false;
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    (route) => (offline ? route.abort() : route.fallback()),
  );
  await page.route(
    (url) => url.pathname === '/api/v1/connections/forgejo',
    (route) => {
      // Even a board that would need setup stays on Settings after a failure.
      linked = false;
      return route.abort();
    },
  );
  await page.goto('/settings.html#connections');
  const typed = page.locator('#forgejo-url');
  await typeAddress(page, 'https://typed.example.com');
  await disconnect(page, 'Forgejo');

  await expect(card(page, 'Forgejo').getByRole('alert')).toBeVisible();
  await expect(typed).toHaveValue('https://typed.example.com');
  await expect(page).toHaveURL(/\/settings\.html/);

  const save = page.locator('#save-connections-button');
  const status = page.locator('#connections-status');
  offline = true;
  await save.click();
  await expect(status).toHaveText(
    'Could not check what is still saved, so nothing was saved. Try again.',
  );

  // The server gets to it after all.
  const removed = await page.request.delete('/api/v1/connections/forgejo');
  expect(removed.ok()).toBe(true);
  forgejo.linked = false;
  offline = false;
  await save.click();
  await expect(status).toHaveText(
    'What is saved for Forgejo changed on the server, so nothing was saved. Check the fields, then save.',
  );
  // The address is the field the server removed, so the typed edit leaves the
  // form and nothing is saved back.
  await expect(typed).not.toHaveValue('https://typed.example.com');
  await expect(card(page, 'Forgejo').getByRole('alert')).toBeHidden();
  await expectNoViolations(page);
  expect(
    await (await page.request.get('/api/v1/settings')).json(),
  ).toMatchObject({ forgejoUrl: 'https://git.example.com' });
});

// The server finishes a lost disconnect before the other forge's is made, so
// the read for that one is what brings the news. Only the page holds the form
// and both cards, so no lower layer sees one answer reach the other forge.
test('what one disconnect reads also reaches the other forge, so Save restores nothing', async ({
  page,
}) => {
  await page.clock.install();
  const forgejo = await linkForgejo(page);
  // The test server has no GitHub sign-in to lose, so one is laid over.
  let github = true;
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          githubOAuthConnected: github,
          forgejoOAuthConnected: forgejo.linked,
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/connections/forgejo',
    (route) => route.abort(),
  );
  await page.goto('/settings.html#connections');
  const address = page.locator('#forgejo-url');
  await expect(address).toHaveValue('https://git.example.com');
  await disconnect(page, 'Forgejo');
  await expect(card(page, 'Forgejo').getByRole('alert')).toBeVisible();

  const removed = await page.request.delete('/api/v1/connections/forgejo');
  expect(removed.ok()).toBe(true);
  forgejo.linked = false;
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github',
    (route) => {
      github = false;
      return route.fulfill({ status: 204 });
    },
  );
  await disconnect(page, 'GitHub');

  await expect(address).toHaveValue('https://git.example.com');
  await expect(card(page, 'Forgejo').getByText('Not connected.')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Disconnect from Forgejo' }),
  ).toHaveCount(0);
  // The fields are what is saved, so there is nothing left to save.
  await expect(page.locator('#connections-save-bar')).toHaveCount(0);
  expect(
    await (await page.request.get('/api/v1/settings')).json(),
  ).toMatchObject({ forgejoUrl: 'https://git.example.com' });
});

// Found at a Save instead, the same news has to reach the card.
test('a Save that reads first says what it found, or goes to sign in', async ({
  page,
}) => {
  await page.clock.install();
  const forgejo = await linkForgejo(page);
  let github = true;
  let ended = false;
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      if (ended) return route.fulfill({ status: 401, json: {} });
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          githubOAuthConnected: github,
          forgejoOAuthConnected: forgejo.linked,
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/v1/connections/'),
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.pathname === '/login.html',
    (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Sign in</h1>' }),
  );
  await page.goto('/settings.html#connections');
  await disconnect(page, 'GitHub');
  await expect(card(page, 'GitHub').getByRole('alert')).toBeVisible();
  // The reads after the disconnect are over, so the Save finds the change.
  await page.waitForLoadState('networkidle');

  const save = page.locator('#save-connections-button');
  github = false;
  // The Save button shows once a field has changed.
  await typeAddress(page, 'https://typed.example.com');
  await save.click();
  await expect(page.locator('#connections-status')).toHaveText(
    'What is saved for GitHub changed on the server, so nothing was saved. Check the fields, then save.',
  );
  await expect(
    card(page, 'GitHub').getByRole('status').filter({ hasText: /\S/ }).first(),
  ).toContainText('GitHub did not confirm the revocation.');

  // A session that ended meanwhile goes to sign in, and saves nothing.
  await disconnect(page, 'Forgejo');
  await expect(card(page, 'Forgejo').getByRole('alert')).toBeVisible();
  ended = true;
  await typeAddress(page, 'https://typed-again.example.com');
  await save.click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

// The page keeps that news for the setup page, which only a later disconnect of
// the last forge opens.
test('a revocation found by a Save goes to /setup with the last forge', async ({
  page,
}) => {
  await page.clock.install();
  const forgejo = await linkForgejo(page);
  await realSetupAnswer(page, forgejo);
  let github = true;
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          githubOAuthConnected: github,
          forgejoOAuthConnected: forgejo.linked,
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github',
    (route) => route.abort(),
  );
  await page.goto('/settings.html#connections');
  await disconnect(page, 'GitHub');
  await expect(card(page, 'GitHub').getByRole('alert')).toBeVisible();
  // The reads after the disconnect are over, so the Save finds the change.
  await page.waitForLoadState('networkidle');

  github = false;
  await typeAddress(page, 'https://typed.example.com');
  await page.locator('#save-connections-button').click();
  await expect(page.locator('#connections-status')).toContainText(
    'What is saved for GitHub changed on the server',
  );
  await disconnect(page, 'Forgejo');

  await expect(page).toHaveURL(/\/setup$/);
  await expect(revokeWarning(page)).toBeVisible();
});

// What the page holds beside the cards goes with the connection too: only the
// real page has the form, its field errors and its two groups.
test('after a disconnect the page forgets what it held about the forge', async ({
  page,
}) => {
  await page.clock.install();
  await linkForgejo(page);
  let clientId = 'old-client';
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) =>
      route.fulfill({
        json: {
          ...linkedSetupFacts,
          forgejo: { ...linkedSetupFacts.forgejo, clientId },
        },
      }),
  );
  // One Save is refused, naming a field, as the server would.
  let refuse = true;
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    (route) => {
      if (route.request().method() !== 'PUT' || !refuse)
        return route.fallback();
      refuse = false;
      return route.fulfill({
        status: 400,
        json: { error: 'forgejoUrl is refused', field: 'forgejoUrl' },
      });
    },
  );
  await page.goto('/settings.html#connections');
  // The address of a linked account is read-only, so the edit goes in through the DOM.
  await typeAddress(page, 'https://typed.example.com');
  await page.locator('#save-connections-button').click();
  const refused = page.locator('#forgejo-url-error');
  await expect(refused).toBeVisible();
  await typeAddress(page, 'https://git.example.com');

  clientId = 'kept-client';
  await disconnect(page, 'Forgejo');

  await expect(refused).toBeHidden();
  // The setup details were read again, or the old Client ID would be offered.
  await expect(card(page, 'Forgejo').getByLabel('Client ID')).toHaveValue(
    'kept-client',
  );
  await expect(page.getByLabel('Instance address')).toHaveValue(
    'https://git.example.com',
  );
  // The fields are what is saved, not an edit still to be made.
  await expect(page.locator('#connections-save-bar')).toHaveCount(0);
});

// Either write could undo the other, and only the page knows both are there.
test('a Save or a disconnect holds off the other disconnects', async ({
  page,
}) => {
  await page.clock.install();
  await linkForgejo(page);
  const gate = () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { held, release: () => release() };
  };
  const put = gate();
  const removal = gate();
  const other = gate();
  let puts = 0;
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      if (route.request().method() === 'PUT') {
        puts++;
        await put.held;
      }
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          githubOAuthConnected: true,
          forgejoOAuthConnected: true,
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github',
    async (route) => {
      await removal.held;
      await route.fulfill({ status: 500, json: {} });
    },
  );
  await page.route(
    (url) => url.pathname === '/api/v1/connections/forgejo',
    async (route) => {
      await other.held;
      await route.fulfill({ status: 500, json: {} });
    },
  );
  await page.goto('/settings.html#connections');
  const github = page.getByRole('button', {
    name: 'Disconnect from GitHub',
    exact: true,
  });
  const forgejo = page.getByRole('button', {
    name: 'Disconnect from Forgejo',
    exact: true,
  });
  await expect(forgejo).toBeEnabled();

  await typeAddress(page, 'https://typed.example.com');
  await page.locator('#save-connections-button').click();
  await expect(github).toBeDisabled();
  await expect(forgejo).toBeDisabled();
  // A second submit, however it comes, sends nothing while one is under way.
  await page
    .locator('#settings-form')
    .evaluate((form: HTMLFormElement) => form.requestSubmit());
  put.release();
  await expect(forgejo).toBeEnabled();
  expect(puts).toBe(1);

  await disconnect(page, 'GitHub');
  await expect(forgejo).toBeDisabled();
  removal.release();
  await expect(forgejo).toBeEnabled();

  await disconnect(page, 'Forgejo');
  await expect(github).toBeDisabled();
  other.release();
  await expect(github).toBeEnabled();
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

// The settings read that follows a setup read changes nothing the Save refused,
// so what the server said about a field stays beside it.
test('a refused field keeps its error through Check again', async ({
  page,
}) => {
  await answerSetup(page, {
    ...notInstalled,
    github: {
      ...notInstalled.github,
      installations: [],
      installationsUnavailable: true,
    },
  });
  let reads = 0;
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    async (route) => {
      if (route.request().method() === 'PUT')
        return route.fulfill({
          status: 400,
          json: {
            error: 'forgejoUrl is refused',
            field: 'forgejoUrl',
          },
        });
      const response = await route.fetch();
      await route.fulfill({
        json: {
          ...(await response.json()),
          githubOAuthConfigured: true,
          githubOAuthConnected: true,
          githubLogin: 'octo-demo',
        },
      });
      reads += 1;
    },
  );
  await page.goto('/settings.html#connections');
  await page.waitForLoadState('networkidle');
  await page.locator('#forgejo-url').fill('https://refused.example.com');
  await page.locator('#save-connections-button').click();
  const refused = page.locator('#forgejo-url-error');
  await expect(refused).toBeVisible();

  const before = reads;
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect.poll(() => reads).toBeGreaterThan(before);
  await page.waitForLoadState('networkidle');

  await expect(refused).toBeVisible();
});
