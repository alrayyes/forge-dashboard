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

const installApp: Facts = {
  ...base,
  github: { ...base.github, authorized: true, account: 'octo-demo' },
};

const noRepositories: Facts = {
  ...linkedSetupFacts,
  github: { ...linkedSetupFacts.github, repositoryCount: 0 },
};

const states: Record<string, Facts> = {
  'nothing linked': base,
  'install the app': installApp,
  'ready to continue': linkedSetupFacts,
  'no repositories visible': noRepositories,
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

const widths = [390, 1280];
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

test('a board with a forge linked is not sent anywhere', async ({ page }) => {
  await page.goto('/pull-requests.html');
  await expect(page).toHaveURL(/pull-requests\.html$/);
});

for (const [name, facts] of Object.entries(states)) {
  for (const width of widths) {
    for (const scheme of schemes) {
      test(`${name} at ${width}px, ${scheme}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: scheme });
        await answerWith(page, facts);
        await page.goto('/setup');
        await expect(
          page.getByRole('heading', { level: 1, name: 'Set up your board' }),
        ).toBeVisible();
        await expect(
          page.locator('[aria-current="step"]').first(),
        ).toBeVisible();
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth >
            document.documentElement.clientWidth,
        );
        expect(overflow).toBe(false);
        await expectNoViolations(page);
      });
    }
  }
}

test('nothing linked: Continue is shut and says why', async ({ page }) => {
  await answerWith(page, base);
  await page.goto('/setup');
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await expect(
    page.getByText('Set up GitHub or Forgejo to continue'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Authorize with GitHub' }),
  ).toBeVisible();
});

test('authorized, not installed: the account row and the install link', async ({
  page,
}) => {
  await answerWith(page, installApp);
  await page.goto('/setup');
  await expect(page.getByText('octo-demo')).toBeVisible();
  await expect(page.getByText('Not installed')).toBeVisible();
  const install = page.getByRole('link', {
    name: 'Install on GitHub (opens in a new tab)',
  });
  await expect(install).toHaveAttribute(
    'href',
    linkedSetupFacts.github.installUrl,
  );
  await expect(install).toHaveAttribute('target', '_blank');
  await expect(install).toHaveAttribute('rel', /noopener/);
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
});

test('a suspended installation says so and does not count (#5316)', async ({
  page,
}) => {
  await answerWith(page, {
    ...installApp,
    github: {
      ...installApp.github,
      installations: [
        { id: 100, accountLogin: 'octo-demo', saved: true, suspended: true },
      ],
    },
  });
  // Nothing else to read, so a board with only this one is sent to setup.
  await page.goto('/pull-requests.html');
  await page.waitForURL('**/setup');
  const row = page.locator('.install-row');
  await expect(row).toHaveText(/octo-demo\s+Suspended/);
  await expect(
    page.getByText('The board does not read a suspended installation.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  await page.setViewportSize({ width: 390, height: 900 });
  for (const scheme of schemes) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectNoViolations(page);
  }
});

test('unreadable installations: said, with Check again and no row as connected (#5316)', async ({
  page,
}) => {
  await answerWith(page, {
    ...installApp,
    github: {
      ...installApp.github,
      installationsUnavailable: true,
      installations: [
        { id: 100, accountLogin: 'octo-demo', saved: true, suspended: false },
        { id: 101, accountLogin: '', saved: true, suspended: true },
      ],
    },
  });
  await page.goto('/setup');
  await expect(page.locator('.install-row')).toHaveText(
    /^\s*Installation 101\s+Suspended when last checked\s*$/,
  );
  await expect(
    page.getByText('Your installations could not be read from GitHub'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
  await expectNoViolations(page);
});

test('ready: Continue opens the board', async ({ page }) => {
  await answerWith(page, linkedSetupFacts);
  await page.goto('/setup');
  await expect(page.getByText('3 repositories found')).toBeVisible();
  await page.getByRole('link', { name: 'Continue' }).click();
  await page.waitForURL(/\/(index\.html)?$/);
});

test('no repositories: says so and offers Check again', async ({ page }) => {
  await answerWith(page, noRepositories);
  await page.goto('/setup');
  await expect(page.getByText('No repositories yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
  // The warning is announced, and the way to fix it opens GitHub in a new tab.
  await expect(page.getByRole('alert')).toContainText(
    'The app can see none of them yet',
  );
  const manage = page.getByRole('link', {
    name: 'Manage access on GitHub (opens in a new tab)',
  });
  await expect(manage).toHaveAttribute('target', '_blank');
  await expect(manage).toHaveAttribute('rel', /noopener/);
});

test('a failed attempt names the cause, an unknown code gets the fallback', async ({
  page,
}) => {
  await answerWith(page, base);
  await page.goto('/setup?error=access_denied');
  await expect(
    page.getByRole('alert').filter({ hasText: 'cancelled or denied' }),
  ).toBeVisible();
  await page.goto('/setup?error=something_new');
  await expect(page.getByRole('alert')).toContainText('nothing was saved');
});

test('a failed app creation says so instead of the fallback and passes axe', async ({
  page,
}) => {
  await answerWith(page, base);
  for (const [code, words] of [
    ['app_creation_failed', /could not finish creating the app/],
    ['app_invalid_state', /Start again with Create a GitHub App/],
  ] as const) {
    await page.goto(`/setup?error=${code}`);
    const alert = page.getByRole('alert');
    await expect(alert).toContainText(words);
    await expect(alert).toContainText('nothing was saved');
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    await expectNoViolations(page);
  }
});

test('a saved or unsaved app says which, never the fallback, and passes axe at 390 and 1280', async ({
  page,
}) => {
  await answerWith(page, base);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/setup?error=app_save_failed');
    const lost = page.getByRole('alert');
    await expect(lost).toContainText('GitHub created the app');
    await expect(lost).toContainText('could not save it');
    await expect(lost).toContainText('Delete the app on GitHub');
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    await expectNoViolations(page);

    await page.goto('/setup?error=apply_failed');
    const unapplied = page.getByRole('alert');
    await expect(unapplied).toContainText('could not apply it');
    await expect(unapplied).not.toContainText('nothing was saved');
    await expect(page.getByText('Something went wrong')).toHaveCount(0);
    await expectNoViolations(page);
  }
});

test('installations_unavailable goes once Check again reads them', async ({
  page,
}) => {
  let unavailable = true;
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) =>
      route.fulfill({
        json: {
          ...installApp,
          github: {
            ...installApp.github,
            installationsUnavailable: unavailable,
          },
        },
      }),
  );
  await page.goto('/setup?error=installations_unavailable');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('could not be read from GitHub');
  unavailable = false;
  await page.getByRole('button', { name: 'Check again' }).first().click();
  await expect(alert).toHaveCount(0);
});

test('installations_unavailable stays while what is listed is not saved', async ({
  page,
}) => {
  let unavailable = true;
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) =>
      route.fulfill({
        json: {
          ...installApp,
          github: {
            ...installApp.github,
            installations: unavailable
              ? []
              : [
                  {
                    id: 100,
                    accountLogin: 'octo-demo',
                    saved: false,
                    suspended: false,
                  },
                ],
            installationsUnavailable: unavailable,
          },
        },
      }),
  );
  await page.goto('/setup?error=installations_unavailable');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('could not be read from GitHub');
  unavailable = false;
  const answered = page.waitForResponse('**/api/v1/setup');
  await page.getByRole('button', { name: 'Check again' }).first().click();
  await answered;
  await page.waitForLoadState('networkidle');
  await expect(alert).toContainText('could not be read from GitHub');
});

test('a pending organization request shows as waiting', async ({ page }) => {
  await answerWith(page, installApp);
  await page.goto('/setup?install=requested');
  await expect(page.getByText('Waiting for owner approval')).toBeVisible();
  // The waiting row has its own Check again, named for the row.
  await expect(
    page.getByRole('button', { name: 'Check again for An organization' }),
  ).toBeVisible();
});

// The redirect names no account, so the page can only say that one is waiting
// and what to do about it (#4585).
test('a request from an owner with an install says what to do, until Check again finds the new one', async ({
  page,
}) => {
  const own = {
    id: 100,
    accountLogin: 'octo-demo',
    saved: true,
    suspended: false,
  };
  let installations = [own];
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) =>
      route.fulfill({
        json: {
          ...linkedSetupFacts,
          github: { ...linkedSetupFacts.github, installations },
        },
      }),
  );
  await page.goto('/setup?install=requested');
  const notice = page.getByText(
    'After an owner approves it, press Check again.',
  );
  await expect(notice).toBeVisible();
  // Temporary: a reload no longer carries the request.
  await expect(page).toHaveURL(/\/setup$/);
  await expectNoViolations(page);

  installations = [own, { ...own, id: 101, accountLogin: 'octo-org' }];
  await page
    .getByRole('button', { name: 'Check again for An organization' })
    .click();
  await expect(page.getByText('octo-org')).toBeVisible();
  await expect(notice).toBeHidden();
  await expect(page.getByText('Waiting for owner approval')).toBeHidden();
  // The button that was pressed is gone, so focus must not fall to the body.
  await expect(
    page.getByRole('heading', { name: 'Install the app' }),
  ).toBeFocused();
});

test('Forgejo: static guidance, no pasted token anywhere', async ({ page }) => {
  await answerWith(page, base);
  await page.goto('/setup');
  await expect(
    page.getByText(linkedSetupFacts.forgejo.redirectUri),
  ).toBeVisible();
  await expect(page.getByText('Confidential client')).toBeVisible();
  // What the page lists is what the server's sign-in asks for, as it states.
  await expect(page.getByText('Permissions requested')).toBeVisible();
  await expect(
    page.getByText(linkedSetupFacts.forgejo.scopes.join(' ')),
  ).toBeVisible();
  await expect(page.getByLabel('Instance address')).toBeVisible();
  await expect(page.getByLabel('Client ID')).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
  await expect(page.getByLabel(/token/i)).toHaveCount(0);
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

test('Forgejo: the link to create the app appears once the address is valid and says it opens a new tab', async ({
  page,
}) => {
  await answerWith(page, base);
  await page.goto('/setup');
  const create = page.getByRole('link', {
    name: 'Create the app on your Forgejo (opens in a new tab)',
  });
  await expect(create).toHaveCount(0);
  await page.getByLabel('Instance address').fill('https://git.example.com');
  await expect(create).toHaveAttribute(
    'href',
    'https://git.example.com/user/settings/applications',
  );
  await expect(create).toHaveAttribute('target', '_blank');
  await expect(create).toHaveAttribute('rel', /noopener/);
});

async function failForgejo(page: Page, error: string, delayMs = 0) {
  await page.route(
    (url) => url.pathname === '/api/v1/connections/forgejo',
    async (route) => {
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      await route.fulfill({ status: 400, json: { error } });
    },
  );
}

async function submitForgejo(page: Page) {
  await page.getByLabel('Instance address').fill('https://git.example.com');
  await page.getByLabel('Client ID').fill('demo-client');
  await page.getByRole('button', { name: /^Authorize with Forgejo/ }).click();
}

test('Forgejo: a refused Authorize shows an alert and moves focus to it', async ({
  page,
}) => {
  await answerWith(page, base);
  await failForgejo(page, 'That address is not a Forgejo instance.');
  await page.goto('/setup');
  await submitForgejo(page);
  const alert = page.getByRole('alert').filter({
    hasText: 'That address is not a Forgejo instance.',
  });
  await expect(alert).toBeVisible();
  await expect(alert).toBeFocused();
  await expect(page.getByLabel('Client ID')).toHaveAttribute(
    'aria-describedby',
    /forgejo-problem/,
  );
});

test('Forgejo: while Authorize is starting the form is busy and the button says so', async ({
  page,
}) => {
  await answerWith(page, base);
  await failForgejo(page, 'slow', 600);
  await page.goto('/setup');
  await submitForgejo(page);
  const busy = page.getByRole('button', { name: 'Authorizing…' });
  await expect(busy).toBeDisabled();
  await expect(page.locator('form[aria-busy="true"]')).toHaveCount(1);
  // Once the refusal arrives the form is idle again under its own name.
  await expect(
    page.getByRole('button', { name: 'Authorize with Forgejo' }),
  ).toBeEnabled();
  await expect(page.locator('form[aria-busy="true"]')).toHaveCount(0);
});

// Each state the sweep above does not reach gets its own scan, once per
// scheme at the phone width.
const extraStates: Record<string, (page: Page) => Promise<void>> = {
  'the failed-attempt banner': async (page) => {
    await answerWith(page, base);
    await page.goto('/setup?error=access_denied');
    await page.getByRole('alert').waitFor();
  },
  'the Forgejo form error': async (page) => {
    await answerWith(page, base);
    await failForgejo(page, 'That address is not a Forgejo instance.');
    await page.goto('/setup');
    await submitForgejo(page);
    await page
      .getByRole('alert')
      .filter({ hasText: 'not a Forgejo' })
      .waitFor();
  },
  'a pending organization request': async (page) => {
    await answerWith(page, installApp);
    await page.goto('/setup?install=requested');
    await page.getByText('Waiting for owner approval').waitFor();
  },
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

test('reflow: at 320px wide and 175% text nothing scrolls sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  for (const facts of [base, noRepositories]) {
    await answerWith(page, facts);
    await page.goto('/setup');
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page.addStyleTag({ content: 'html { font-size: 175% !important; }' });
    // Name what sticks out, so a failure says where.
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll('body *')]
        .filter((e) => e.getBoundingClientRect().right > window.innerWidth)
        .map((e) => `${e.tagName.toLowerCase()}.${e.className}`),
    );
    expect(wide).toEqual([]);
  }
});

test('Sign out is on the page', async ({ page }) => {
  await answerWith(page, base);
  await page.goto('/setup');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
});

test('Sign out stays on the page when the setup details cannot be loaded', async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname === '/api/v1/setup',
    (route) => route.fulfill({ status: 500, body: 'nope' }),
  );
  await page.goto('/setup');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
});

// A board with no GitHub App in effect has nowhere else to make one, so
// Settings stays open for it (#5988). Settings only reads the facts; the
// button is the real page's.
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

  test('the setup page links to Settings when no App is set up', async ({
    page,
  }) => {
    await answerWith(page, noApp);
    await page.goto('/setup');
    await page
      .getByRole('link', { name: 'Create a GitHub App in Settings' })
      .click();
    await expect(page).toHaveURL(/settings\.html#connections$/);
    await expect(
      page.getByRole('button', { name: 'Create a GitHub App' }),
    ).toBeVisible();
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

  for (const [what, saved] of [
    ['a saved username', { githubUsername: 'octo-demo' }],
    [
      'a saved token',
      { githubToken: 'ghp_demo0000000000000000000000000000000000' },
    ],
  ] as const) {
    test(`a board with ${what} is not sent to setup`, async ({ page }) => {
      await realSetup(page);
      const saveResult = await page.request.put('/api/v1/settings', {
        data: saved,
      });
      expect(saveResult.ok()).toBe(true);
      await page.goto('/pull-requests.html');
      await page.waitForLoadState('networkidle');
      await expect(page).toHaveURL(/pull-requests\.html$/);
    });
  }
});
