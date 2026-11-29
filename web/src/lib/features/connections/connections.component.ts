import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  type MockRoute,
  mockFetch,
} from '../../../../.storybook/mock-fetch.js';
import { ForgejoConnection, GitHubConnection } from './index.js';

// The two Connections cards' sign-in area. What each state says is
// state.test.ts; here it is what the person can press and what that sends.

const settings = {
  githubOAuthConfigured: true,
  githubOAuthConnected: false,
  githubLogin: '',
  githubTokenSet: false,
  githubAppInstallationId: 0,
  forgejoOAuthConfigured: false,
  forgejoOAuthConnected: false,
  forgejoUsername: '',
  forgejoUrl: '',
  forgejoTokenSet: false,
};

const facts = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo/installations/new',
    authorized: false,
    account: '',
    installations: [] as { id: number; accountLogin: string; saved: boolean }[],
    installationsUnavailable: false,
    repositoryCount: 0,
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
  },
};

let restore = () => {};
afterEach(() => {
  restore();
  history.replaceState(null, '', location.pathname + location.search);
});

function answer(route: Omit<MockRoute, 'match'>) {
  const sent: unknown[] = [];
  restore = mockFetch([
    {
      match: /\/api\/v1\/connections\//,
      // A fragment, so following it leaves the test page where it is.
      body: { authorizeUrl: '#authorize' },
      onCall: (body) => sent.push(JSON.parse(body)),
      ...route,
    },
  ]);
  return sent;
}

const github = (over = {}, factsOver = {}, props = {}) =>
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

test('GitHub: Connect asks to come back to Settings and follows the answer', async () => {
  const sent = answer({});
  const screen = await github();

  await expect.element(screen.getByText('Not connected.')).toBeVisible();
  const button = screen.getByRole('button', { name: 'Connect GitHub' });
  await expect.element(button).toHaveAttribute('type', 'button');
  await button.click();

  await expect.poll(() => location.hash).toBe('#authorize');
  expect(sent).toEqual([{ returnTo: 'settings' }]);
});

test('GitHub: while it starts the button is busy', async () => {
  answer({ hang: true });
  const screen = await github();
  await screen.getByRole('button', { name: 'Connect GitHub' }).click();

  const busy = screen.getByRole('button', { name: 'Connecting…' });
  await expect.element(busy).toBeDisabled();
  await expect.element(busy).toHaveAttribute('aria-busy', 'true');
});

test('GitHub: a start that fails says so and can be tried again', async () => {
  answer({ status: 500, body: { error: 'boom' } });
  const screen = await github();
  await screen.getByRole('button', { name: 'Connect GitHub' }).click();

  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/GitHub could not be reached from here\./);
  await expect
    .element(screen.getByRole('button', { name: 'Connect GitHub' }))
    .toBeEnabled();
});

test('GitHub: a server without a GitHub App says so and offers no button', async () => {
  const screen = await github({ githubOAuthConfigured: false });

  await expect
    .element(screen.getByText('This server has no GitHub App configured.'))
    .toBeVisible();
  await expect.element(screen.getByRole('button')).not.toBeInTheDocument();
});

test('GitHub: the failed sign-in it came back from is announced and focused', async () => {
  const screen = await github({}, {}, { error: 'It was cancelled.' });

  const alert = screen.getByRole('alert');
  await expect.element(alert).toHaveTextContent('It was cancelled.');
  await expect.element(alert).toHaveFocus();
});

const signedIn = { githubOAuthConnected: true, githubLogin: 'octo-demo' };

test('GitHub connected and installed: the account and a way to change it', async () => {
  const screen = await github(signedIn, {
    installations: [{ id: 1, accountLogin: 'octo-org', saved: true }],
  });

  await expect
    .element(screen.getByText('Connected as octo-demo'))
    .toBeVisible();
  await expect.element(screen.getByText('App installed on')).toBeVisible();
  await expect.element(screen.getByText('octo-org')).toBeVisible();
  const manage = screen.getByRole('link', {
    name: 'Add or change repositories on GitHub (opens in a new tab)',
  });
  await expect.element(manage).toHaveAttribute('target', '_blank');
  await expect
    .element(screen.getByRole('button', { name: 'Connect GitHub' }))
    .not.toBeInTheDocument();
});

test('GitHub connected, not installed: the install link stays in this tab and notes where it came from', async () => {
  sessionStorage.clear();
  const screen = await github(signedIn);

  await expect
    .element(screen.getByText('The app is not installed yet.'))
    .toBeVisible();
  const install = screen.getByRole('link', { name: 'Install the app' });
  await expect
    .element(install)
    .toHaveAttribute('href', facts.github.installUrl);
  // A new tab would start with empty session storage.
  await expect.element(install).not.toHaveAttribute('target');

  const element = install.element();
  element.addEventListener('click', (e) => e.preventDefault());
  await install.click();
  expect(sessionStorage.length).toBe(1);
  sessionStorage.clear();
});

test('GitHub: an install an owner still has to approve says it is waiting', async () => {
  const screen = await github(signedIn, {}, { installRequested: true });

  await expect
    .element(
      screen.getByText(
        'Waiting for an organization owner to approve the install.',
      ),
    )
    .toBeVisible();
});

async function fill(
  screen: Awaited<ReturnType<typeof forgejo>>,
  address = 'https://git.example.com',
  client = 'demo-client',
) {
  await screen.getByLabelText('Instance address').fill(address);
  if (client) await screen.getByLabelText(/^Client ID/).fill(client);
}

test('Forgejo: Connect sends the address, the Client ID and where to come back to', async () => {
  const sent = answer({});
  const screen = await forgejo();

  await expect
    .element(screen.getByText(facts.forgejo.redirectUri))
    .toBeVisible();
  await expect
    .element(screen.getByText('write:repository read:user'))
    .toBeVisible();
  await fill(screen);
  await screen.getByRole('button', { name: 'Connect Forgejo' }).click();

  await expect.poll(() => location.hash).toBe('#authorize');
  expect(sent).toEqual([
    {
      instanceUrl: 'https://git.example.com',
      clientId: 'demo-client',
      returnTo: 'settings',
    },
  ]);
});

test('Forgejo: the fields block no surrounding form, and Enter connects without submitting it', async () => {
  const sent = answer({});
  const form = document.body.appendChild(document.createElement('form'));
  let submitted = 0;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submitted++;
  });
  const screen = await forgejo();
  form.appendChild(screen.container);
  // The surrounding form has a button, as Settings has Save.
  form.appendChild(document.createElement('button')).textContent = 'Save';

  await screen.getByLabelText('Instance address').fill('not a url');
  expect(form.checkValidity()).toBe(true);

  await fill(screen);
  await userEvent.keyboard('{Enter}');

  await expect.poll(() => sent.length).toBe(1);
  expect(submitted).toBe(0);
  form.remove();
});

test('Forgejo: empty fields are left to the server, whose words are shown and focused', async () => {
  const sent = answer({
    status: 400,
    body: { error: 'clientId is the Client ID of the app you created' },
  });
  const screen = await forgejo();
  await screen.getByRole('button', { name: 'Connect Forgejo' }).click();

  const alert = screen.getByRole('alert');
  await expect.element(alert).toMatchTextContent(/clientId is the Client ID/);
  await expect.element(alert).toHaveFocus();
  expect(sent).toEqual([{ instanceUrl: '', returnTo: 'settings' }]);
});

test('Forgejo: the server refusal is shown and the button works again', async () => {
  answer({ status: 400, body: { error: 'That is not a Forgejo.' } });
  const screen = await forgejo();
  await fill(screen);
  await screen.getByRole('button', { name: 'Connect Forgejo' }).click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('That is not a Forgejo.');
  await expect
    .element(screen.getByRole('button', { name: 'Connect Forgejo' }))
    .toBeEnabled();
});

test('Forgejo: with a server client the Client ID is optional and left out when empty', async () => {
  const sent = answer({});
  const screen = await forgejo({
    forgejoOAuthConfigured: true,
    forgejoUrl: 'https://git.example.com',
  });

  // The saved address is there already.
  await expect
    .element(screen.getByLabelText('Instance address'))
    .toHaveValue('https://git.example.com');
  await expect
    .element(screen.getByLabelText('Client ID (optional)'))
    .toBeVisible();
  await expect
    .element(screen.getByText('Redirect URI:'))
    .not.toBeInTheDocument();
  await screen.getByRole('button', { name: 'Connect Forgejo' }).click();

  await expect.poll(() => sent.length).toBe(1);
  expect(sent).toEqual([
    { instanceUrl: 'https://git.example.com', returnTo: 'settings' },
  ]);
});

test('Forgejo connected: the account and instance, and no sign-in fields', async () => {
  const screen = await forgejo({
    forgejoOAuthConnected: true,
    forgejoUsername: 'octo-demo',
    forgejoUrl: 'https://git.example.com',
  });

  await expect
    .element(screen.getByText('Connected as octo-demo on git.example.com'))
    .toBeVisible();
  await expect.element(screen.getByRole('button')).not.toBeInTheDocument();
  await expect.element(screen.getByRole('textbox')).not.toBeInTheDocument();
});

test('without the setup details the sign-in still works and offers a retry', async () => {
  let retried = 0;
  const screen = await forgejo(
    {},
    { facts: null, factsFailed: true, onretry: () => retried++ },
  );

  await expect
    .element(screen.getByText(/The setup details could not be loaded\./))
    .toBeVisible();
  await screen.getByRole('button', { name: 'Try again' }).click();
  expect(retried).toBe(1);
  await expect
    .element(screen.getByRole('button', { name: 'Connect Forgejo' }))
    .toBeVisible();
});

test('on a phone every control is at least 44px high', async () => {
  await page.viewport(390, 800);
  const screen = await forgejo();
  await screen
    .getByLabelText('Instance address')
    .fill('https://git.example.com');
  const controls = [
    screen.getByRole('button', { name: 'Connect Forgejo' }),
    screen.getByRole('button', { name: 'Copy redirect URI' }),
    screen.getByRole('link', {
      name: 'Create the app on your Forgejo (opens in a new tab)',
    }),
  ];
  for (const control of controls) {
    await expect.element(control).toBeVisible();
    expect(
      control.element().getBoundingClientRect().height,
    ).toBeGreaterThanOrEqual(44);
  }
  await page.viewport(1280, 800);
});
