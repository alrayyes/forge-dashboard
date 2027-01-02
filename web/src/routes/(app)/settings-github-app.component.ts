// The GitHub App section of Settings -> Connections (#5341). What it says and
// sends is features/connections/github-app.component.ts; here it is the real Settings page inside
// the real layout, with the app's styles, over a stand-in server: the page
// around the card, axe, and the phone layout.
//
// Moved from tests/settings-github-app.spec.ts (#5931). The harness gives the
// test bodies the part of Playwright's API they were written in.
// https://github.com/alrayyes/forge-dashboard/issues/5341

import { type Component, createRawSnippet, mount, unmount } from 'svelte';
import { beforeEach, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { firstRefresh } from '#lib/data/first-refresh.svelte.js';
import { fullDashboard } from '#lib/data/pull-dashboard-fixture.js';
import { body as releasesBody } from '#lib/data/releases-fixture.js';
import {
  AxeBuilder,
  expect,
  page as harness,
  type Page,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import FIXTURE from '#lib/settings-page.fixture.json';
import { setTimezoneSetting } from '#lib/time.svelte.js';
import {
  settingsBody,
  settingsSummaryBody,
} from '../../../../tests/settings-body-helper';
import Layout from './+layout.svelte';
import Settings from './settings/+page.svelte';

// What the layout and the page's other cards ask for, as a fresh server
// answers it. A test's own route is newer, so it wins.
const answers: Record<string, unknown> = {
  ...FIXTURE.answers,
  '/api/v1/settings': settingsBody(FIXTURE.answers['/api/v1/settings']),
  '/api/v1/setup': {
    ...FIXTURE.answers['/api/v1/setup'],
    forgejo: { ...FIXTURE.answers['/api/v1/setup'].forgejo, clientId: '' },
  },
  '/api/v1/tokens': [],
  '/api/version': { version: 'dev', apiVersion: 'v1' },
  '/api/v1/settings/theme': { theme: '' },
  '/api/v1/settings/summary': settingsSummaryBody({}),
  '/api/v1/presence': { heartbeatSeconds: 60, idleAfterSeconds: 180 },
  '/api/v1/forge-notifications': {
    forgejo: 'off',
    notifications: [],
  },
  '/api/v1/releases': releasesBody([]),
};

// What a page load does: Settings inside the layout, at the address's hash.
async function load(address: string) {
  const [, hash] = address.split('#');
  resetDashboardRead();
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  history.replaceState(history.state, '', `#${hash}`);
  const screenPage = Settings as Component;
  await render(Layout, {
    children: createRawSnippet(() => ({
      render: () => '<div></div>',
      setup: (target) => {
        const app = mount(screenPage, { target });
        return () => {
          void unmount(app);
        };
      },
    })),
  });
  await document.fonts.ready;
}

beforeEach(async () => {
  setTimezoneSetting('');
  // The live stream never connects.
  vi.stubGlobal(
    'EventSource',
    class {
      readyState = 0;
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  await harness.route(
    (url) => url.pathname === '/api/v1/dashboard',
    (route) => route.fulfill({ json: fullDashboard([]) }),
  );
  await harness.route(
    (url) => url.pathname in answers,
    (route) =>
      route.fulfill({
        json: answers[new URL(route.request().url()).pathname],
      }),
  );
});

// The harness's test, whose page loads Settings inside the layout.
test.beforeEach(async ({ page }) => {
  page.goto = load;
});

const saved = {
  active: false,
  appId: 42,
  clientId: 'Iv1.demo',
  slug: 'demo-forge-board',
  name: 'demo-forge-board',
  owner: 'octo-demo',
  settingsUrl: 'https://github.com/apps/demo-forge-board',
  permissionsUrl: '',
  missingPermissions: null,
  installations: [],
  webhook: 'unmanaged',
};

const status = (over: Record<string, unknown>) => ({
  app: saved,
  canSave: true,
  savedUnreadable: false,
  publicAddress: true,
  urls: { homepage: '', callback: '', setup: '' },
  replacement: null,
  ...over,
});

async function answerApp(
  page: Page,
  read: unknown,
  removed?: unknown,
  put?: { code: number; json: unknown },
): Promise<string[]> {
  const methods: string[] = [];
  await page.route(
    (url) => url.pathname === '/api/v1/connections/github/app',
    (route) => {
      const method = route.request().method();
      methods.push(method);
      if (method === 'PUT' && put) {
        return route.fulfill({ status: put.code, json: put.json });
      }
      return route.fulfill({
        json:
          method === 'DELETE'
            ? { status: removed, signInRemoved: false, revoked: null }
            : read,
      });
    },
  );
  return methods;
}

async function expectNoViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

for (const [width, scheme] of [
  [390, 'light'],
  [1280, 'dark'],
] as const) {
  test(`a saved app is named and removed after a confirmation, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    const methods = await answerApp(page, status({}), status({ app: null }));
    await page.goto('/settings.html#connections');

    const section = page.locator('.github-app');
    await expect(
      section.getByText('demo-forge-board', { exact: true }),
    ).toBeVisible();
    await expectNoViolations(page);

    await section.getByRole('button', { name: 'Remove saved app' }).click();
    await expect(
      section.getByRole('heading', { name: 'Remove demo-forge-board?' }),
    ).toBeVisible();
    await expect(
      section.getByRole('button', { name: 'Confirm removal' }),
    ).toBeFocused();
    await expectNoViolations(page);
    // No sideways scrolling at 390px.
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);

    await page.waitForTimeout(450);
    await section.getByRole('button', { name: 'Confirm removal' }).click();
    await expect(section.locator('.done')).toHaveText('Removed the saved app.');
    await expect(
      section.getByRole('button', { name: 'Create a GitHub App' }),
    ).toBeVisible();
    expect(methods).toEqual(['GET', 'DELETE']);
    await expectNoViolations(page);
  });
}

test('an unreadable saved app is announced and removable', async ({ page }) => {
  await answerApp(
    page,
    status({ savedUnreadable: true, app: null }),
    status({ app: null }),
  );
  await page.goto('/settings.html#connections');

  const section = page.locator('.github-app');
  await expect(section.getByRole('alert')).toContainText("can't open it");
  await expectNoViolations(page);
  await section.getByRole('button', { name: 'Remove saved app' }).click();
  await expect(
    section.getByRole('heading', { name: 'Remove the saved app?' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    section.getByRole('button', { name: 'Remove saved app' }),
  ).toBeFocused();
});

// Settings-01 (#5341): with no app the card explains the choices.
test('with no app the card passes an accessibility check', async ({ page }) => {
  await answerApp(page, status({ app: null }));
  await page.goto('/settings.html#connections');
  await expect(
    page.getByRole('button', { name: 'Enter an existing app instead' }),
  ).toBeVisible();

  await expect(page.getByText(/no GitHub App configured/)).toHaveCount(0);
  await expectNoViolations(page);
});

// Replace secret or key (#5341): the same App ID, a new secret or key, and the
// sign-in and installations stay.
test('a saved app has its secret or key replaced through the form', async ({
  page,
}) => {
  const methods = await answerApp(page, status({}), undefined, {
    code: 200,
    json: { status: status({}), signInRemoved: false, revoked: null },
  });
  await page.goto('/settings.html#connections');

  const section = page.locator('.github-app');
  await section.getByRole('button', { name: 'Replace secret or key' }).click();
  await expect(section.getByLabel('App ID')).toBeFocused();
  await expectNoViolations(page);

  await page.keyboard.press('Escape');
  await expect(section.getByLabel('App ID')).toHaveCount(0);
  await expect(
    section.getByRole('button', { name: 'Replace secret or key' }),
  ).toBeFocused();

  await section.getByRole('button', { name: 'Replace secret or key' }).click();
  await section.getByLabel('App ID').fill('42');
  await section.getByLabel('Client ID').fill('Iv1.demo');
  await section.getByLabel('Client secret').fill('shh');
  await section
    .getByLabel('Private key')
    .fill(
      '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
    );
  await section.getByRole('button', { name: 'Save GitHub App' }).click();
  await expect(section.getByLabel('App ID')).toHaveCount(0);
  expect(methods).toEqual(['GET', 'PUT']);
  await expectNoViolations(page);
});

// The card is mounted by the GitHub sign-in, which the page shows once the
// settings are read. With them unreadable there is no GitHub part to Settings
// at all, so no app card and no read of the app either.
test('the app card waits for the settings to be read', async ({ page }) => {
  const methods = await answerApp(page, status({}));
  await page.route(
    (url) => url.pathname === '/api/v1/settings',
    (route) => route.fulfill({ status: 500, json: { error: 'unreadable' } }),
  );
  await page.goto('/settings.html#connections');

  await expect(page.getByRole('heading', { name: 'GitHub' })).toBeVisible();
  // The read has failed once the page says so, on the Behaviour tab.
  await expect(page.locator('#issues-status')).toContainText(
    'Settings could not be loaded',
  );
  await expect(page.locator('.github-app')).toHaveCount(0);
  expect(methods).toEqual([]);
});

for (const [width, scheme] of [
  [390, 'light'],
  [768, 'light'],
  [1280, 'dark'],
] as const) {
  test(`an app entered by hand is checked, marked and saved, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    const methods = await answerApp(page, status({ app: null }), undefined, {
      code: 400,
      json: {
        error: 'GitHub did not accept privateKey for this clientId.',
        field: 'privateKey',
      },
    });
    const sent: unknown[] = [];
    // Newer than answerApp's route, so it sees each request first.
    await page.route(
      (url) => url.pathname === '/api/v1/connections/github/app',
      (route) => {
        if (route.request().method() === 'PUT')
          sent.push(route.request().postDataJSON());
        return route.fallback();
      },
    );
    await page.goto('/settings.html#connections');

    const section = page.locator('.github-app');
    await section
      .getByRole('button', { name: 'Enter an existing app instead' })
      .click();
    await expect(section.getByLabel('Client secret')).toHaveAttribute(
      'type',
      'password',
    );
    await expectNoViolations(page);

    // No App ID to type: GitHub says it (#8409).
    await expect(section.getByLabel('App ID')).toHaveCount(0);

    // Nothing typed: every field says so, beside itself, and none is sent.
    await section.getByRole('button', { name: 'Save GitHub App' }).click();
    await expect(section.getByLabel('Client ID')).toBeFocused();
    await expect(section.getByLabel('Client ID')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await expect(section.getByLabel('Client ID')).toHaveAccessibleDescription(
      /Enter the Client ID/,
    );
    expect(methods).toEqual(['GET']);
    await expectNoViolations(page);

    // The server refuses the key: the message sits beside the key.
    await section.getByLabel('Client ID').fill('Iv1.demo');
    await section.getByLabel('Client secret').fill('shh');
    await section
      .getByLabel('Private key')
      .fill(
        '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
      );
    await section.getByRole('button', { name: 'Save GitHub App' }).click();
    await expect(section.getByLabel('Private key')).toBeFocused();
    await expect(section.getByLabel('Private key')).toHaveAccessibleDescription(
      /did not accept Private key for this Client ID/,
    );
    expect(methods).toEqual(['GET', 'PUT']);
    expect(sent).toEqual([
      {
        clientId: 'Iv1.demo',
        clientSecret: 'shh',
        privateKey:
          '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
        webhook: false,
      },
    ]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await expectNoViolations(page);
  });
}

const missingPermissions = [
  {
    name: 'pull_requests',
    required: 'write',
    granted: 'read',
    optional: false,
  },
  { name: 'checks', required: 'read', granted: 'none', optional: false },
  { name: 'workflows', required: 'write', granted: 'none', optional: true },
];

for (const [width, scheme] of [
  [390, 'light'],
  [1280, 'dark'],
] as const) {
  test(`a webhook that was not set and missing permissions are explained, then retried, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    const notSet = {
      ...saved,
      webhook: 'not_set',
      missingPermissions,
      installations: [
        {
          id: 1,
          accountLogin: 'an-organization-with-a-very-long-demo-name',
          settingsUrl: '',
          missingPermissions: [
            ...missingPermissions,
            {
              name: 'issues',
              required: 'write',
              granted: 'read',
              optional: false,
            },
          ],
        },
        {
          id: 2,
          accountLogin: 'globex-demo',
          settingsUrl: '',
          missingPermissions: null,
        },
      ],
    };
    const put: unknown[] = [];
    await page.route(
      (url) => url.pathname === '/api/v1/connections/github/app',
      (route) => {
        if (route.request().method() === 'PUT') {
          put.push(route.request().postDataJSON());
          return route.fulfill({
            json: {
              status: status({ app: { ...saved, webhook: 'set' } }),
              signInRemoved: false,
              revoked: null,
            },
          });
        }
        return route.fulfill({ json: status({ app: notSet }) });
      },
    );
    await page.goto('/settings.html#connections');

    const section = page.locator('.github-app');
    const warning = section.getByRole('group', { name: 'Required: 2 missing' });
    // The first list is the permissions; the second is the steps.
    await expect(
      warning.getByRole('list').first().getByRole('listitem'),
    ).toHaveText([/Pull requests.*Needs write/s, /Checks.*Needs read/s]);
    await expect(
      section.getByText(/globex-demo: its permissions couldn't be checked/),
    ).toBeVisible();
    // Optional permissions are not warned about: they have their own quiet box.
    // The installation's block leaves out the three the app itself lacks.
    await expect(warning.getByText('Workflows')).toHaveCount(0);
    await expect(
      section
        .locator('#github-app-optional')
        .getByRole('list')
        .first()
        .getByRole('listitem'),
    ).toHaveText([/Workflows.*Needs write/s]);
    await expect(section.getByText(/not accepted on/)).toHaveText([
      /Required: 1 not accepted on an-organization-with/,
    ]);
    await expect(
      section.getByText(/The webhook could not be set/),
    ).toBeVisible();
    await expectNoViolations(page);

    await section
      .getByRole('button', { name: 'Try the webhook again' })
      .click();
    const box = section.getByRole('checkbox', {
      name: 'Set up instant updates',
    });
    await expect(box).toBeChecked();
    await expect(section.getByLabel('App ID')).toBeFocused();
    await expectNoViolations(page);

    await section.getByLabel('App ID').fill('42');
    await section.getByLabel('Client ID').fill('Iv1.demo');
    await section.getByLabel('Client secret').fill('shh');
    await section
      .getByLabel('Private key')
      .fill(
        '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----',
      );
    await section.getByRole('button', { name: 'Save GitHub App' }).click();
    await expect(section.getByText(/Instant updates are on/)).toBeVisible();
    expect(put[0]).toMatchObject({
      appId: 42,
      webhook: true,
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await expectNoViolations(page);
  });

  test(`a saved app can be left for another one, after a confirmation, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await page.route(
      (url) => url.pathname === '/api/v1/connections/github/app',
      (route) => route.fulfill({ json: status({ app: saved }) }),
    );
    await page.goto('/settings.html#connections');

    const section = page.locator('.github-app');
    await section.getByRole('button', { name: 'Use a different app' }).click();
    const box = section.locator('.confirmation');
    await expect(
      box.getByRole('heading', {
        name: 'Use a different app instead of demo-forge-board?',
      }),
    ).toBeVisible();
    await expect(
      box.getByText(/forgets this app and its secrets/),
    ).toBeVisible();
    await expect(box.getByRole('button', { name: 'Continue' })).toBeFocused();
    await expectNoViolations(page);

    // Past the guard against a double click on the button that opened it.
    await page.waitForTimeout(600);
    await box.getByRole('button', { name: 'Continue' }).click();
    await expect(
      section.getByRole('heading', { name: 'A different app' }),
    ).toBeFocused();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await expectNoViolations(page);
  });

  test(`the webhook box on the by-hand form is off by default and disabled for a private address, ${width}px ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: scheme });
    await answerApp(page, status({ app: null, publicAddress: false }));
    await page.goto('/settings.html#connections');

    const section = page.locator('.github-app');
    await section
      .getByRole('button', { name: 'Enter an existing app instead' })
      .click();
    const box = section.getByRole('checkbox', {
      name: 'Set up instant updates',
    });
    await expect(box).toBeDisabled();
    await expect(box).not.toBeChecked();
    await expect(box).toHaveAccessibleDescription(/GitHub can't reach/);
    await expectNoViolations(page);
  });
}

for (const width of [390, 1280]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the optional-permissions notes link to GitHub, ${width}px ${scheme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: scheme });
      const lacking = [
        {
          name: 'deployments',
          required: 'read',
          granted: 'none',
          optional: true,
        },
      ];
      const appPage =
        'https://github.com/settings/apps/demo-forge-board/permissions';
      const installationPage =
        'https://github.com/organizations/an-organization-with-a-very-long-demo-name/settings/installations/1';
      await answerApp(
        page,
        status({
          app: {
            ...saved,
            permissionsUrl: appPage,
            missingPermissions: lacking,
            installations: [
              {
                id: 1,
                accountLogin: 'acme-demo',
                settingsUrl: installationPage,
                // The app lacks deployments itself, so this is one it has.
                missingPermissions: [
                  { ...lacking[0], name: 'security_events' },
                ],
              },
            ],
          },
        }),
      );
      await page.goto('/settings.html#connections');

      const section = page.locator('.github-app');
      await expect(
        section.getByRole('link', {
          name: 'App permissions on GitHub (opens in a new tab)',
        }),
      ).toHaveAttribute('href', appPage);
      await expect(
        section.getByRole('link', {
          name: 'acme-demo installation settings on GitHub (opens in a new tab)',
        }),
      ).toHaveAttribute('href', installationPage);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
      await expectNoViolations(page);
    });
  }
}
