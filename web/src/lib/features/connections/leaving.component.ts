import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFetch } from '../../../../.storybook/mock-fetch.js';
import { leaveAllowed, resetLeave } from '../../settings-leave.js';
import { ForgejoConnection, GitHubConnection } from './index.js';

// What a person is told before a sign-in or an install takes them off
// Settings, and that nothing starts until they say so. The wording of each
// warning, and which addresses count as another instance, is state.test.ts.

const settings = {
  githubOAuthConfigured: true,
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
};
const githubSignedIn = { githubOAuthConnected: true, githubLogin: 'octo-demo' };
const forgejoSignedIn = {
  forgejoOAuthConnected: true,
  forgejoUsername: 'octo-demo',
  forgejoUrl: 'https://git.example.com',
};
const tokenSaved = {
  forgejoTokenSet: true,
  forgejoUrl: 'https://git.example.com',
};

const facts = {
  refreshed: true,
  github: {
    configured: true,
    // A fragment, so following it leaves the test page where it is.
    installUrl: '#install',
    authorized: true,
    account: 'octo-demo',
    installations: [] as {
      id: number;
      accountLogin: string;
      saved: boolean;
      suspended: boolean;
    }[],
    installationsUnavailable: false,
    repositoryCount: 0,
  },
  forgejo: {
    redirectUri:
      'https://board.example.com/api/v1/connections/forgejo/callback',
    scopes: ['read:user'],
    instanceUrl: '',
    linked: false,
    account: '',
    repositoryCount: 0,
    reachable: true,
    choices: null,
  },
};
const installed = {
  installations: [
    { id: 1, accountLogin: 'octo-org', saved: true, suspended: false },
  ],
};

const unsaved = ['Behaviour'];
const unsavedText = /discards your unsaved changes in Behaviour/;

let restore = () => {};
afterEach(() => {
  resetLeave();
  restore();
  vi.useRealTimers();
  sessionStorage.clear();
  history.replaceState(null, '', location.pathname + location.search);
});

function answer() {
  const sent: unknown[] = [];
  restore = mockFetch([
    {
      match: /\/api\/v1\/connections\//,
      body: { authorizeUrl: '#authorize' },
      onCall: (body) => sent.push(JSON.parse(body)),
    },
  ]);
  return sent;
}

const github = (over = {}, props = {}, factsOver = {}) =>
  render(GitHubConnection, {
    settings: { ...settings, ...over },
    facts: { ...facts, github: { ...facts.github, ...factsOver } },
    ...props,
  });

const forgejo = (over = {}, props = {}) =>
  render(ForgejoConnection, {
    settings: { ...settings, ...over },
    facts,
    ...props,
  });

const button = (name: string) =>
  page.getByRole('button', { name, exact: true });

// Past the guard against the second half of a double click.
async function goOn(forge: 'GitHub' | 'Forgejo') {
  vi.advanceTimersByTime(500);
  await button(`Continue to ${forge}`).click();
}

const starts = [
  {
    name: 'GitHub Connect',
    forge: 'GitHub',
    control: 'Connect GitHub',
    draw: () => github({}, { unsaved }),
    sends: { returnTo: 'settings' },
  },
  {
    name: 'GitHub Sign in again',
    forge: 'GitHub',
    control: 'Sign in again to GitHub',
    draw: () => github(githubSignedIn, { unsaved }),
    sends: { returnTo: 'settings' },
  },
  {
    name: 'Forgejo Connect',
    forge: 'Forgejo',
    control: 'Connect Forgejo',
    draw: () => forgejo({ forgejoUrl: 'https://git.example.com' }, { unsaved }),
    sends: { instanceUrl: 'https://git.example.com', returnTo: 'settings' },
  },
  {
    name: 'Forgejo Sign in again',
    forge: 'Forgejo',
    control: 'Sign in again to Forgejo',
    draw: () => forgejo(forgejoSignedIn, { unsaved }),
    sends: { instanceUrl: 'https://git.example.com', returnTo: 'settings' },
  },
] as const;

for (const start of starts) {
  test(`${start.name} with unsaved changes warns and starts only on Continue`, async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const sent = answer();
    const screen = await start.draw();

    await button(start.control).click();
    await expect.element(screen.getByText(unsavedText)).toBeVisible();
    const proceed = button(`Continue to ${start.forge}`);
    await expect.element(proceed).toHaveFocus();
    await expect.element(proceed).toHaveAccessibleDescription(unsavedText);
    expect(sent).toEqual([]);

    await button(`Cancel leaving for ${start.forge}`).click();
    await expect.element(screen.getByText(unsavedText)).not.toBeInTheDocument();
    await expect.element(button(start.control)).toHaveFocus();
    expect(sent).toEqual([]);

    await button(start.control).click();
    await goOn(start.forge);
    await expect.poll(() => location.hash).toBe('#authorize');
    expect(sent).toEqual([start.sends]);
  });
}

for (const [link, over] of [
  ['Install the app on GitHub', {}],
  ['Add or change repositories on GitHub', installed],
] as const) {
  test(`"${link}" with unsaved changes warns and leaves only on Continue`, async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const screen = await github(githubSignedIn, { unsaved }, over);
    const anchor = screen.getByRole('link', { name: link });

    await anchor.click();
    await expect.element(screen.getByText(unsavedText)).toBeVisible();
    expect(location.hash).toBe('');
    expect(sessionStorage.length).toBe(0);

    await button('Cancel leaving for GitHub').click();
    await expect.element(anchor).toHaveFocus();
    expect(location.hash).toBe('');

    // Settings' own leave prompt must not follow the card's.
    expect(leaveAllowed()).toBe(false);
    await anchor.click();
    await goOn('GitHub');
    await expect.poll(() => location.hash).toBe('#install');
    expect(leaveAllowed()).toBe(true);
    // The note that brings the person back to Settings.
    expect(sessionStorage.length).toBe(1);
  });
}

test('an install link opened in another tab is not held back, as this page stays', async () => {
  const screen = await github(githubSignedIn, { unsaved });
  const anchor = screen.getByRole('link', {
    name: 'Install the app on GitHub',
  });
  let held: boolean | undefined;
  const watch = (e: Event) => {
    held = e.defaultPrevented;
    e.preventDefault();
  };
  window.addEventListener('click', watch, { once: true });

  anchor.element().dispatchEvent(
    new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    }),
  );

  expect(held).toBe(false);
  await expect.element(screen.getByText(unsavedText)).not.toBeInTheDocument();
});

test('an install link does nothing while the page is writing', async () => {
  const screen = await github(githubSignedIn, { blocked: true });

  await screen.getByRole('link', { name: 'Install the app on GitHub' }).click();

  expect(location.hash).toBe('');
  expect(sessionStorage.length).toBe(0);
});

test('Forgejo: another instance than the saved token is said before anything starts', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const sent = answer();
  const screen = await forgejo(tokenSaved);
  const address = screen.getByLabelText('Instance address');
  await address.fill('https://other.example.com');
  await screen.getByLabelText(/^Client ID/).fill('demo-client');

  await userEvent.keyboard('{Enter}');

  const warning = screen.getByText(
    'The saved Forgejo token belongs to https://git.example.com. Signing in to https://other.example.com removes it.',
  );
  await expect.element(warning).toBeVisible();
  expect(sent).toEqual([]);

  // What it says follows the address that would be sent.
  await address.fill('https://third.example.com');
  await expect
    .element(screen.getByText(/Signing in to https:\/\/third\.example\.com/))
    .toBeVisible();

  await goOn('Forgejo');
  await expect.poll(() => location.hash).toBe('#authorize');
  expect(sent).toEqual([
    {
      instanceUrl: 'https://third.example.com',
      clientId: 'demo-client',
      returnTo: 'settings',
    },
  ]);
});

test('Forgejo: stored per-repository choices are said to go with another instance (#5364)', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const sent = answer();
  const withChoices = {
    ...facts,
    forgejo: {
      ...facts.forgejo,
      choices: { instanceUrl: 'https://git.example.com' },
    },
  };
  const screen = await render(ForgejoConnection, {
    settings,
    facts: withChoices,
  });
  const address = screen.getByLabelText('Instance address');
  await address.fill('https://other.example.com');
  await screen.getByLabelText(/^Client ID/).fill('demo-client');

  await userEvent.keyboard('{Enter}');

  await expect
    .element(
      screen.getByText(
        /Signing in to https:\/\/other\.example\.com deletes your Forgejo choices for https:\/\/git\.example\.com/,
      ),
    )
    .toBeVisible();
  expect(sent).toEqual([]);

  // The same instance, spelled another way, keeps them: nothing is asked.
  await address.fill('HTTPS://Git.Example.com:443/');
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => location.hash).toBe('#authorize');
});

test('Forgejo: going back to the saved instance takes the warning away', async () => {
  const sent = answer();
  const screen = await forgejo(tokenSaved);
  const address = screen.getByLabelText('Instance address');
  await address.fill('https://other.example.com');
  await button('Connect Forgejo').click();
  await expect.element(button('Continue to Forgejo')).toBeVisible();

  await address.fill('https://git.example.com/');

  await expect.element(button('Continue to Forgejo')).not.toBeInTheDocument();
  await button('Connect Forgejo').click();
  await expect.poll(() => location.hash).toBe('#authorize');
  expect(sent).toHaveLength(1);
});

test('Escape closes the warning and starts nothing', async () => {
  const sent = answer();
  const screen = await github({}, { unsaved });
  await button('Connect GitHub').click();
  await expect.element(button('Continue to GitHub')).toHaveFocus();

  await userEvent.keyboard('{Escape}');

  await expect.element(screen.getByText(unsavedText)).not.toBeInTheDocument();
  await expect.element(button('Connect GitHub')).toHaveFocus();
  expect(sent).toEqual([]);
});

test('a double click does not get past the warning', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const sent = answer();
  await github({}, { unsaved });
  await button('Connect GitHub').click();

  await button('Continue to GitHub').click();

  await expect.element(button('Continue to GitHub')).toBeVisible();
  expect(sent).toEqual([]);
});

test('the warning closes when the page starts writing', async () => {
  const sent = answer();
  const screen = await github({}, { unsaved });
  await button('Connect GitHub').click();
  await expect.element(screen.getByText(unsavedText)).toBeVisible();

  await screen.rerender({ blocked: true });

  await expect.element(screen.getByText(unsavedText)).not.toBeInTheDocument();
  expect(sent).toEqual([]);
});

for (const width of [320, 390]) {
  test(`at ${width}px the warning fits and both buttons are 44px high`, async () => {
    await page.viewport(width, 800);
    const screen = await forgejo(
      {
        ...tokenSaved,
        forgejoUrl: `https://${'a'.repeat(60)}.example.com`,
      },
      { unsaved },
    );
    await screen
      .getByLabelText('Instance address')
      .fill(`https://${'b'.repeat(60)}.example.com`);
    await button('Connect Forgejo').click();
    await expect.element(button('Continue to Forgejo')).toBeVisible();

    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    for (const name of ['Continue to Forgejo', 'Cancel leaving for Forgejo'])
      expect(
        button(name).element().getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(44);
    await page.viewport(1280, 720);
  });
}

test('what is typed for Forgejo is something a GitHub sign-in would lose', async () => {
  const sent = answer();
  const screen = await github({}, { typedForgejo: true });

  await button('Connect GitHub').click();

  await expect
    .element(screen.getByText(/what you typed in the Forgejo sign-in fields/))
    .toBeVisible();
  expect(sent).toEqual([]);
});

for (const [field, value] of [
  ['Client ID', 'client-123'],
  ['Instance address', 'https://other.example.com'],
] as const) {
  test(`Forgejo reports a typed ${field}, and its removal`, async () => {
    const told: boolean[] = [];
    const screen = await forgejo(
      {},
      { onpending: (pending: boolean) => told.push(pending) },
    );
    const input = screen.getByRole('textbox', { name: field });

    await input.fill(value);
    await expect.poll(() => told.at(-1)).toBe(true);

    await input.fill('');
    await expect.poll(() => told.at(-1)).toBe(false);
  });
}

test('Forgejo reports nothing typed for the address it filled in itself', async () => {
  const told: boolean[] = [];
  const screen = await forgejo(tokenSaved, {
    onpending: (pending: boolean) => told.push(pending),
  });
  const address = screen.getByRole('textbox', { name: 'Instance address' });

  await address.fill('https://other.example.com');
  await expect.poll(() => told.at(-1)).toBe(true);
  await address.fill('https://git.example.com');

  await expect.poll(() => told.at(-1)).toBe(false);
});
