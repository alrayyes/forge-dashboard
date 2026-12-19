import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { AXE_TAGS } from '#lib/dialog-axe.js';
import {
  type MockRoute,
  mockFetch,
} from '../../../../.storybook/mock-fetch.js';
import type { Schema } from '../../data/api.js';
import ConnectionsCards from './ConnectionsCards.svelte';

// The two Connections cards as the Settings page draws them: the token and
// username fields, their badges, hints and refusals. The sign-in area inside
// each card is connections.component.ts; here it is only that it is mounted.

const settings = {
  githubOAuthConfigured: false,
  githubOAuthConnected: false,
  githubLogin: '',
  githubTokenSet: false,
  githubAppInstallationId: 0,
  githubUsername: '',
  forgejoOAuthConfigured: false,
  forgejoOAuthConnected: false,
  forgejoUsername: '',
  forgejoUrl: '',
  forgejoTokenSet: false,
} as unknown as Schema<'SettingsResponse'>;

let restore = () => {};
afterEach(() => {
  restore();
  vi.useRealTimers();
});

const base = {
  githubToken: '',
  githubTokenShown: false,
  githubUsername: '',
  githubAppInstallationId: '',
  forgejoUrl: '',
  forgejoToken: '',
  forgejoTokenShown: false,
  forgejoUsername: '',
  savedSettings: null,
  setupFacts: null,
  setupFactsFailed: false,
  signInReturn: {
    forge: 'github' as const,
    message: '',
    installRequested: false,
    installationsUnreadable: false,
  },
  listedBefore: null,
  githubTokenSet: false,
  githubAppConfigured: false,
  forgejoTokenSet: false,
  skippedAvatarHostList: [] as string[],
  fieldErrors: {} as Record<string, string>,
  saving: false,
  disconnecting: null,
  revokeFoundLater: false,
  unsavedGroups: [] as string[],
  typedForgejo: false,
  onretry: () => {},
  onpending: () => {},
  ondisconnecting: () => {},
  ondisconnected: () => {},
};

test('shows a card for each forge with its token and username fields', async () => {
  await render(ConnectionsCards, base);
  await expect
    .element(page.getByRole('heading', { name: 'GitHub', level: 2 }))
    .toBeVisible();
  await expect
    .element(page.getByRole('heading', { name: 'Forgejo', level: 2 }))
    .toBeVisible();
  await expect.element(page.getByLabelText('Instance URL')).toBeVisible();
  await expect
    .element(page.getByLabelText(/^Personal access token/))
    .toBeVisible();
  await expect.element(page.getByLabelText(/^API token/)).toBeVisible();
});

test('keeps a token masked until the person asks to see it', async () => {
  await render(ConnectionsCards, base);
  const token = page.getByLabelText(/^Personal access token/);
  await expect.element(token).toHaveAttribute('type', 'password');
  await userEvent.click(
    page.getByRole('button', { name: 'Show personal access token' }),
  );
  await expect.element(token).toHaveAttribute('type', 'text');
  await expect
    .element(page.getByRole('button', { name: 'Hide personal access token' }))
    .toBeVisible();
});

test('says a saved token is kept, and offers to leave the field blank', async () => {
  await render(ConnectionsCards, {
    ...base,
    githubTokenSet: true,
    forgejoTokenSet: true,
  });
  await expect
    .element(page.getByText('Token saved. Leave blank to keep it.').first())
    .toBeVisible();
  await expect
    .element(page.getByLabelText(/^Personal access token/))
    .toHaveAttribute('placeholder', 'Unchanged');
});

test('flags a field the server refused and shows the refusal', async () => {
  await render(ConnectionsCards, {
    ...base,
    fieldErrors: { forgejoUrl: 'Not a URL' },
  });
  const url = page.getByLabelText('Instance URL');
  await expect.element(url).toHaveAttribute('aria-invalid', 'true');
  await expect
    .element(url)
    .toHaveAttribute('aria-describedby', 'forgejo-url-hint forgejo-url-error');
  await expect.element(page.getByText('Not a URL')).toBeVisible();
});

test('shows the App installation field only when the App is configured', async () => {
  const { rerender } = await render(ConnectionsCards, base);
  await expect
    .element(page.getByLabelText(/GitHub App installation ID/))
    .not.toBeVisible();
  await rerender({ ...base, githubAppConfigured: true });
  await userEvent.click(
    page.getByRole('button', { name: 'Advanced: installation ID' }),
  );
  await expect
    .element(page.getByLabelText(/GitHub App installation ID/))
    .toBeVisible();
});

test('points the token help at the typed instance, and waits until there is one', async () => {
  const { rerender } = await render(ConnectionsCards, base);
  await page
    .elementLocator(
      document.getElementById('forgejo-token-hint-toggle') as HTMLElement,
    )
    .click();
  await expect
    .element(page.getByText('(fill in the instance URL above first)'))
    .toBeVisible();
  await rerender({ ...base, forgejoUrl: 'git.example.com/' });
  await expect
    .element(page.getByRole('link', { name: /token settings/ }))
    .toHaveAttribute(
      'href',
      'https://git.example.com/user/settings/applications',
    );
});

test('locks the instance URL while Forgejo sign-in is connected', async () => {
  await render(ConnectionsCards, {
    ...base,
    savedSettings: { ...settings, forgejoOAuthConnected: true },
  });
  await expect
    .element(page.getByLabelText('Instance URL'))
    .toHaveAttribute('readonly');
  await expect
    .element(page.getByText('Disconnect to use a different instance.'))
    .toBeVisible();
});

test('names the hosts whose avatars are skipped', async () => {
  await render(ConnectionsCards, {
    ...base,
    skippedAvatarHostList: ['avatars.example.com'],
  });
  await expect.element(page.getByText('avatars.example.com')).toBeVisible();
  await expect
    .element(page.getByText(/Initials are shown instead/))
    .toBeVisible();
});

test('lets the person type into a field', async () => {
  await render(ConnectionsCards, base);
  await userEvent.fill(page.getByLabelText('Instance URL'), 'git.example.com');
  await expect
    .element(page.getByLabelText('Instance URL'))
    .toHaveValue('git.example.com');
});

// Props the way `bind:` hands them over: a getter and a setter per field, so
// what the section writes comes back to the test.
function bound(initial: Record<string, string | boolean> = {}) {
  const values: Record<string, string | boolean> = {
    githubToken: '',
    githubTokenShown: false,
    githubUsername: '',
    githubAppInstallationId: '',
    forgejoUrl: '',
    forgejoToken: '',
    forgejoTokenShown: false,
    forgejoUsername: '',
    ...initial,
  };
  const props: Record<string, unknown> = { ...base };
  for (const key of Object.keys(values)) {
    Object.defineProperty(props, key, {
      enumerable: true,
      get: () => values[key],
      set: (v) => {
        values[key] = v;
      },
    });
  }
  return { props, values };
}

test('writes what is typed back to the page, field by field', async () => {
  const { props, values } = bound();
  props.githubAppConfigured = true;
  await render(ConnectionsCards, props);
  await userEvent.click(
    page.getByRole('button', { name: 'Advanced: installation ID' }),
  );
  await userEvent.fill(
    page.getByLabelText(/^Personal access token/),
    'ghp_demo',
  );
  await userEvent.fill(
    page.getByLabelText(/^GitHub App installation ID/),
    '1234',
  );
  await userEvent.fill(page.getByLabelText(/^Username/).first(), 'octo-demo');
  await userEvent.fill(page.getByLabelText('Instance URL'), 'git.example.com');
  await userEvent.fill(page.getByLabelText(/^API token/), 'fj-demo');
  await userEvent.fill(page.getByLabelText(/^Username/).nth(1), 'fj-demo');
  expect(values).toMatchObject({
    githubToken: 'ghp_demo',
    githubAppInstallationId: '1234',
    githubUsername: 'octo-demo',
    forgejoUrl: 'git.example.com',
    forgejoToken: 'fj-demo',
    forgejoUsername: 'fj-demo',
  });
});

test('shows what the page already holds in the fields', async () => {
  const { props } = bound({
    githubToken: 'ghp_held',
    forgejoUrl: 'git.held.example',
  });
  await render(ConnectionsCards, props);
  await expect
    .element(page.getByLabelText(/^Personal access token/))
    .toHaveValue('ghp_held');
  await expect
    .element(page.getByLabelText('Instance URL'))
    .toHaveValue('git.held.example');
});

test('reports each Show and Hide press to the page', async () => {
  const { props, values } = bound();
  await render(ConnectionsCards, props);
  const github = page.getByRole('button', {
    name: 'Show personal access token',
  });
  await expect.element(github).toHaveAttribute('aria-pressed', 'false');
  await userEvent.click(github);
  expect(values.githubTokenShown).toBe(true);
  await userEvent.click(page.getByRole('button', { name: 'Show API token' }));
  expect(values.forgejoTokenShown).toBe(true);
});

test('hides the Configured badge until a token is saved', async () => {
  const { rerender } = await render(ConnectionsCards, base);
  await expect.element(page.getByText('Configured').first()).not.toBeVisible();
  await rerender({ ...base, githubTokenSet: true, forgejoTokenSet: true });
  await expect.element(page.getByText('Configured').first()).toBeVisible();
  await expect.element(page.getByText('Configured').nth(1)).toBeVisible();
});

test('ties each field to its hint, the refusal when there is one, and the avatar note', async () => {
  await render(ConnectionsCards, {
    ...base,
    fieldErrors: { githubUsername: 'Not a username' },
    skippedAvatarHostList: ['avatars.example.com'],
  });
  await expect
    .element(page.getByLabelText(/^Username/).first())
    .toHaveAttribute(
      'aria-describedby',
      'github-username-hint github-username-error',
    );
  await expect
    .element(page.getByLabelText('Instance URL'))
    .toHaveAttribute(
      'aria-describedby',
      'forgejo-url-hint forgejo-avatar-skipped',
    );
});

// The sign-in cards report to the page through the section.
const connected = {
  ...settings,
  githubOAuthConnected: true,
  githubLogin: 'octo-demo',
  forgejoOAuthConfigured: true,
  forgejoOAuthConnected: true,
  forgejoUsername: 'octo-demo',
  forgejoUrl: 'https://git.example.com',
} as unknown as Schema<'SettingsResponse'>;

const setupFacts = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo/installations/new',
    authorized: true,
    account: 'octo-demo',
    installations: [],
    installationsUnavailable: false,
    repositoryCount: 0,
  },
  forgejo: {
    redirectUri:
      'https://board.example.com/api/v1/connections/forgejo/callback',
    scopes: ['read:user'],
    instanceUrl: '',
    linked: true,
    account: 'octo-demo',
    repositoryCount: 0,
    reachable: true,
    choices: null,
  },
} as unknown as Schema<'SetupResponse'>;

for (const forge of ['GitHub', 'Forgejo'] as const) {
  test(`${forge}: a rejected sign-in says so beside Sign in again`, async () => {
    answer();
    await render(ConnectionsCards, {
      ...base,
      savedSettings: {
        ...connected,
        // GitHub offers Sign in again only where the server has its OAuth client.
        githubOAuthConfigured: true,
        [`${forge.toLowerCase()}OAuthNeedsSignIn`]: true,
      } as Schema<'SettingsResponse'>,
      setupFacts,
    });
    await expect
      .element(page.getByText(/rejected the saved sign-in/))
      .toBeVisible();
    await expect
      .element(
        page.getByRole('button', {
          name: `Sign in again to ${forge}`,
          exact: true,
        }),
      )
      .toBeVisible();
  });
}

function answer(del: Omit<MockRoute, 'match'> = {}) {
  restore = mockFetch([
    { match: /\/api\/v1\/connections\/github\/app$/, hang: true },
    { match: /\/api\/v1\/connections\//, status: 204, ...del },
    { match: /\/api\/v1\/settings/, body: settings },
  ]);
}

for (const forge of ['GitHub', 'Forgejo'] as const) {
  const key = forge.toLowerCase();

  test(`${forge}: Try again reaches the page's retry`, async () => {
    const onretry = vi.fn();
    await render(ConnectionsCards, {
      ...base,
      savedSettings: settings,
      setupFactsFailed: true,
      onretry,
    });
    await page
      .getByRole('button', { name: `Try again: ${forge} setup details` })
      .click();
    expect(onretry).toHaveBeenCalledTimes(1);
  });

  test(`${forge}: a disconnect tells the page which forge is busy, then free, then what came of it`, async () => {
    answer();
    const ondisconnecting = vi.fn();
    const ondisconnected = vi.fn();
    await render(ConnectionsCards, {
      ...base,
      savedSettings: connected,
      setupFacts,
      ondisconnecting,
      ondisconnected,
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    await page
      .getByRole('button', { name: `Disconnect from ${forge}`, exact: true })
      .click();
    vi.setSystemTime(Date.now() + 500);
    await page
      .getByRole('button', {
        name: `Confirm disconnect from ${forge}`,
        exact: true,
      })
      .click();
    await expect.poll(() => ondisconnected.mock.calls.length).toBe(1);
    expect(ondisconnected.mock.calls[0][0]).toBe(key);
    expect(ondisconnected.mock.calls[0][1]).toMatchObject({ kind: 'removed' });
    expect(ondisconnecting.mock.calls).toEqual([[key], [null]]);
  });
}

test('Forgejo: tells the page when a sign-in form holds something typed', async () => {
  const onpending = vi.fn();
  await render(ConnectionsCards, {
    ...base,
    savedSettings: { ...settings, forgejoOAuthConfigured: true },
    setupFacts,
    onpending,
  });
  await expect.poll(() => onpending.mock.lastCall?.[0]).toBe(false);
  await page.getByLabelText(/^Client ID/).fill('demo-client');
  await expect.poll(() => onpending.mock.lastCall?.[0]).toBe(true);
});

// The saved-token note beside the step list (#7358).
const signedIn = {
  ...settings,
  githubOAuthConfigured: true,
  githubOAuthConnected: true,
  githubLogin: 'octo-demo',
  githubTokenSet: true,
} as unknown as Schema<'SettingsResponse'>;

const github = (installations: object[]) =>
  ({
    github: {
      configured: true,
      installUrl: 'https://github.com/apps/demo/installations/new',
      account: '',
      installations,
      installationsUnavailable: false,
    },
    forgejo: {
      redirectUri:
        'https://board.example.com/api/v1/connections/forgejo/callback',
      scopes: ['write:repository', 'read:user'],
      instanceUrl: '',
      linked: false,
      account: '',
      repositoryCount: 0,
      reachable: true,
      choices: null,
    },
  }) as never;

const tokenNote =
  /A token is saved, but it isn't in use while you're signed in with GitHub\./;

test('says a saved token is not in use while signed in and the app is not installed', async () => {
  await render(ConnectionsCards, {
    ...base,
    githubTokenSet: true,
    savedSettings: signedIn,
    setupFacts: github([]),
  });
  await expect.element(page.getByText(tokenNote)).toBeVisible();
  // The note only: the card's other controls sit on the page background here,
  // not on the card surface they have in Settings.
  const result = await axe.run(page.getByText(tokenNote).element(), {
    runOnly: { type: 'tag', values: AXE_TAGS },
  });
  expect(result.violations).toEqual([]);
});

test('says nothing about a saved token that is in use', async () => {
  const installed = [
    { id: 1, accountLogin: 'octo-org', saved: true, suspended: false },
  ];
  const cases = [
    { savedSettings: signedIn, setupFacts: github(installed) },
    {
      savedSettings: { ...signedIn, githubOAuthConnected: false },
      setupFacts: github([]),
    },
    { savedSettings: signedIn, setupFacts: null },
  ];
  const noToken = {
    githubTokenSet: false,
    savedSettings: { ...signedIn, githubTokenSet: false },
    setupFacts: github([]),
  };
  for (const over of [...cases, noToken]) {
    const { unmount } = await render(ConnectionsCards, {
      ...base,
      githubTokenSet: true,
      ...over,
    });
    await expect
      .element(
        page.getByRole('heading', { name: 'Or use a personal access token' }),
      )
      .toBeVisible();
    await expect.element(page.getByText(tokenNote)).not.toBeInTheDocument();
    unmount();
  }
});

// The installation ID sits behind a disclosure (#7358).
const advanced = () =>
  page.getByRole('button', { name: 'Advanced: installation ID' });
const idField = () =>
  page.getByLabelText('GitHub App installation ID (optional)');
const idHint =
  "Only needed when GitHub sign-in isn't set up on this server. Signing in finds your installations by itself, and an ID here is used only when none were found.";
const withApp = { ...base, githubAppConfigured: true };

test('the installation ID is closed behind Advanced while sign-in is set up and none is saved', async () => {
  await render(ConnectionsCards, {
    ...withApp,
    savedSettings: signedIn,
  });
  await expect.element(advanced()).toHaveAttribute('aria-expanded', 'false');
  await expect.element(idField()).not.toBeVisible();

  await userEvent.click(advanced());
  await expect.element(advanced()).toHaveAttribute('aria-expanded', 'true');
  await expect.element(idField()).toBeVisible();
  await expect.element(page.getByText(idHint)).toBeVisible();
});

test('the installation ID is open when a value is saved', async () => {
  await render(ConnectionsCards, {
    ...withApp,
    savedSettings: { ...signedIn, githubAppInstallationId: 12345678 },
  });
  await expect.element(advanced()).toHaveAttribute('aria-expanded', 'true');
  await expect.element(idField()).toBeVisible();
});

test('the installation ID is open when sign-in with GitHub is not set up', async () => {
  await render(ConnectionsCards, {
    ...withApp,
    savedSettings: { ...signedIn, githubOAuthConfigured: false },
  });
  await expect.element(advanced()).toHaveAttribute('aria-expanded', 'true');
  await expect.element(idField()).toBeVisible();
});

test('the installation ID is open when the server refused it', async () => {
  await render(ConnectionsCards, {
    ...withApp,
    savedSettings: signedIn,
    fieldErrors: { githubAppInstallationId: 'Not a number' },
  });
  await expect.element(page.getByText('Not a number')).toBeVisible();
});

test('opening the installation ID by hand stays open when the settings load later', async () => {
  const { rerender } = await render(ConnectionsCards, withApp);
  await userEvent.click(advanced());
  await rerender({ ...withApp, savedSettings: signedIn });
  await expect.element(advanced()).toHaveAttribute('aria-expanded', 'true');
});
