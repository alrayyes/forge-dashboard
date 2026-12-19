import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { AXE_TAGS } from '#lib/dialog-axe.js';
import {
  type MockRoute,
  mockFetch,
} from '../../../../.storybook/mock-fetch.js';
import {
  ForgejoConnection,
  ForgejoSignIn,
  GitHubConnection,
  GitHubSignIn,
} from './index.js';

// The two Connections cards' sign-in area. What each state says is
// state.test.ts; here it is what the person can press and what that sends.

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

const facts = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo/installations/new',
    authorized: false,
    account: '',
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
    scopes: ['write:repository', 'read:user'],
    instanceUrl: '',
    linked: false,
    account: '',
    repositoryCount: 0,
    reachable: true,
    choices: null,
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

test('GitHub: without sign-in set up it names what is missing and offers no button', async () => {
  const screen = await github({ githubOAuthConfigured: false });

  await expect
    .element(screen.getByText(/Sign-in with GitHub is not set up/))
    .toHaveTextContent(
      'Sign-in with GitHub is not set up on this server. It needs GITHUB_APP_CLIENT_ID and GITHUB_APP_CLIENT_SECRET.',
    );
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
    installations: [
      { id: 1, accountLogin: 'octo-org', saved: true, suspended: false },
    ],
  });

  await expect
    .element(screen.getByText('Connected as octo-demo'))
    .toBeVisible();
  await expect.element(screen.getByText('App installed on')).toBeVisible();
  await expect.element(screen.getByText('octo-org')).toBeVisible();
  const manage = screen.getByRole('link', {
    name: 'Add or change repositories on GitHub',
  });
  // A new tab would start with empty session storage, and not come back.
  await expect.element(manage).not.toHaveAttribute('target');
  sessionStorage.clear();
  manage.element().addEventListener('click', (e) => e.preventDefault());
  await manage.click();
  expect(sessionStorage.length).toBe(1);
  sessionStorage.clear();
  await expect
    .element(screen.getByRole('button', { name: 'Connect GitHub' }))
    .not.toBeInTheDocument();
});

test('GitHub connected, not installed: the install link stays in this tab and notes where it came from', async () => {
  sessionStorage.clear();
  const screen = await github(signedIn);

  const install = screen.getByRole('link', {
    name: 'Install the app on GitHub',
  });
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

  await expect.element(screen.getByText(approval)).toBeVisible();
  await expect
    .element(screen.getByRole('button', { name: 'Check again' }))
    .toBeVisible();
  await expect
    .element(screen.getByText('The app is not installed yet.'))
    .not.toBeInTheDocument();
});

const approval =
  'Waiting for an organization owner to approve the install. After they approve it, press Check again.';

test('GitHub: a request beside an installed account says so, names none and checks again', async () => {
  let retried = 0;
  const screen = await github(
    signedIn,
    {
      installations: [
        { id: 1, accountLogin: 'octo-demo', saved: true, suspended: false },
      ],
    },
    { installRequested: true, onretry: () => retried++ },
  );

  await expect.element(screen.getByText(approval)).toBeVisible();
  await expect.element(screen.getByText('App installed on')).toBeVisible();
  const button = screen.getByRole('button', { name: 'Check again' });
  await expect.element(button).toHaveAttribute('type', 'button');
  await button.click();

  expect(retried).toBe(1);
  await expect
    .element(screen.getByText('Checked again. Still waiting for approval.'))
    .toBeVisible();
  await expect.element(button).toHaveFocus();
});

test('GitHub: a request with GitHub unreadable offers one Check again', async () => {
  const screen = await github(
    signedIn,
    { installationsUnavailable: true },
    { installRequested: true },
  );

  await expect.element(screen.getByText(approval)).toBeVisible();
  expect(
    screen.getByRole('button', { name: 'Check again' }).elements(),
  ).toHaveLength(1);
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

  // Nothing in it is required, so an empty card cannot hold up Save.
  expect(form.checkValidity()).toBe(true);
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

const forgejoSignedIn = {
  forgejoOAuthConnected: true,
  forgejoUsername: 'octo-demo',
  forgejoUrl: 'https://git.example.com',
};

test('Forgejo connected: the account and instance, and no sign-in fields', async () => {
  const screen = await forgejo(forgejoSignedIn);

  await expect
    .element(screen.getByText('Connected as octo-demo on git.example.com'))
    .toBeVisible();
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
  await screen
    .getByRole('button', { name: 'Try again: Forgejo setup details' })
    .click();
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

// Settings is one form around Save, so the card goes inside one here.
function insideForm(container: HTMLElement) {
  const form = document.body.appendChild(document.createElement('form'));
  const seen = { submitted: 0 };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    seen.submitted++;
  });
  form.appendChild(container);
  return { form, seen };
}

for (const [name, mount] of [
  ['Connect GitHub', () => github()],
  ['Connect Forgejo', () => forgejo()],
] as const) {
  test(`${name} does not submit the form around it`, async () => {
    const sent = answer({});
    const screen = await mount();
    const { form, seen } = insideForm(screen.container);

    const button = screen.getByRole('button', { name });
    // The click handler would prevent a submit button's default too, so
    // only the attribute tells them apart.
    await expect.element(button).toHaveAttribute('type', 'button');
    await button.click();

    await expect.poll(() => sent.length).toBe(1);
    expect(seen.submitted).toBe(0);
    form.remove();
  });
}

test('on the setup page the Forgejo fields are a form that requires both', async () => {
  const screen = await render(ForgejoSignIn, {
    asForm: true,
    label: 'Authorize with Forgejo',
    busyLabel: 'Authorizing…',
  });

  const address = screen.getByLabelText('Instance address');
  await expect.element(address).toHaveAttribute('required');
  await expect.element(address).toHaveAttribute('type', 'url');
  await expect
    .element(screen.getByLabelText('Client ID'))
    .toHaveAttribute('required');
  await expect
    .element(screen.getByRole('button'))
    .toHaveAttribute('type', 'submit');
});

for (const [forge, mount] of [
  [
    'GitHub',
    () =>
      render(GitHubSignIn, {
        label: 'Connect',
        busyLabel: 'Connecting…',
        onstart: () => {},
        onfail: () => {},
      }),
  ],
  [
    'Forgejo',
    () => render(ForgejoSignIn, { label: 'Connect', busyLabel: 'Connecting…' }),
  ],
] as const) {
  test(`${forge}: coming Back from the forge, the button is usable again`, async () => {
    answer({ hang: true });
    const screen = await mount();
    await screen.getByRole('button', { name: 'Connect' }).click();
    await expect.element(screen.getByRole('button')).toBeDisabled();

    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true }),
    );

    await expect
      .element(screen.getByRole('button', { name: 'Connect' }))
      .toBeEnabled();
  });
}

test('GitHub: trying again drops the failure it came back with', async () => {
  answer({ hang: true });
  const screen = await github({}, {}, { error: 'It was cancelled.' });

  await screen.getByRole('button', { name: 'Connect GitHub' }).click();

  await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
});

test('GitHub: a second start drops the failure of the first', async () => {
  answer({ status: 500 });
  const screen = await github();
  await screen.getByRole('button', { name: 'Connect GitHub' }).click();
  await expect.element(screen.getByRole('alert')).toBeVisible();

  restore();
  answer({ hang: true });
  await screen.getByRole('button', { name: 'Connect GitHub' }).click();

  await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
});

const unreadable = 'Your installations could not be read from GitHub just now.';

test('GitHub: unreadable installations are said once, with a way to check again', async () => {
  let retried = 0;
  const screen = await github(
    signedIn,
    { installationsUnavailable: true },
    { installationsUnreadable: true, onretry: () => retried++ },
  );

  expect(screen.getByText(unreadable).elements()).toHaveLength(1);
  await screen.getByRole('button', { name: 'Check again' }).click();
  expect(retried).toBe(1);
});

test('GitHub: after a sign-in that could not read them, checking again clears the message and keeps focus on the card', async () => {
  const screen = await github(signedIn, {}, { installationsUnreadable: true });
  // Reads and takes focus like any other failed sign-in.
  await expect.element(screen.getByRole('alert')).toHaveFocus();
  await expect.element(screen.getByRole('alert')).toHaveClass('problem');

  await screen.getByRole('button', { name: 'Check again' }).click();

  await expect.element(screen.getByText(unreadable)).not.toBeInTheDocument();
  await expect
    .element(screen.getByText('Connected as octo-demo'))
    .toHaveFocus();
});

const listed = {
  installations: [
    { id: 1, accountLogin: 'octo-org', saved: true, suspended: false },
  ],
};

test('GitHub: a listed installation is not under a message that it could not be read', async () => {
  const screen = await github(signedIn, listed, {
    installationsUnreadable: true,
  });

  await expect.element(screen.getByText('octo-org')).toBeVisible();
  await expect.element(screen.getByText(unreadable)).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole('button', { name: 'Check again' }))
    .not.toBeInTheDocument();
});

test('GitHub: the message waits for the installations before it is announced', async () => {
  const screen = await github(
    signedIn,
    {},
    { facts: null, installationsUnreadable: true },
  );

  await expect
    .element(screen.getByText('Connected as octo-demo'))
    .toBeVisible();
  await expect.element(screen.getByText(unreadable)).not.toBeInTheDocument();
});

const stillUnreadable = 'Checked again. They still could not be read.';

test('GitHub: a running check is busy and keeps focus, and one that still fails says so', async () => {
  const answers: (() => void)[] = [];
  const screen = await github(
    signedIn,
    { installationsUnavailable: true },
    { onretry: () => new Promise<void>((done) => answers.push(done)) },
  );
  const button = screen.getByRole('button', { name: 'Check again' });
  await expect.element(button).toHaveAttribute('type', 'button');
  await button.click();

  const busy = screen.getByRole('button', { name: 'Checking…' });
  await expect.element(busy).toHaveAttribute('aria-busy', 'true');
  await expect.element(busy).toHaveAttribute('aria-disabled', 'true');
  await expect.element(busy).toHaveFocus();
  // A second press while it runs asks nothing more.
  await userEvent.keyboard('{Enter}');
  expect(answers).toHaveLength(1);
  // The card's other status region, first on the card, is Disconnect's.
  const said = screen.getByRole('status').last();
  await expect.element(said).toHaveTextContent('');

  answers[0]();

  await expect.element(said).toHaveTextContent(stillUnreadable);
  await expect.element(button).toHaveFocus();
  await expect.element(button).not.toHaveAttribute('aria-disabled');

  // Emptied while the next one runs, so the same words are said again.
  await button.click();
  await expect.element(said).toHaveTextContent('');
  answers[1]();
  await expect.element(said).toHaveTextContent(stillUnreadable);
});

async function expectNoAxeViolations(node: Element) {
  const result = await axe.run(node, {
    runOnly: { type: 'tag', values: AXE_TAGS },
  });
  expect(result.violations).toEqual([]);
}

const paused = {
  id: 3,
  accountLogin: 'octo-paused',
  saved: true,
  suspended: true,
};
const unsuspend =
  'The board does not read a suspended installation. Unsuspend it on GitHub, then reload this page.';

test('GitHub: a suspended installation says so, and not that it is connected', async () => {
  const screen = await github(signedIn, { installations: [paused] });

  await expect.element(screen.getByText('App suspended on')).toBeVisible();
  await expect
    .element(screen.getByRole('listitem'))
    .toMatchTextContent(/^\s*octo-paused\s+Suspended\s*$/);
  await expect.element(screen.getByText(unsuspend)).toBeVisible();
  await expect
    .element(screen.getByText('Connected', { exact: true }))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByText('App installed on'))
    .not.toBeInTheDocument();
  await expect
    .element(screen.getByText('The app is not installed yet.'))
    .not.toBeInTheDocument();
  const manage = screen.getByRole('link', { name: 'Manage the app on GitHub' });
  await expect.element(manage).toHaveAttribute('href', facts.github.installUrl);
  // A new tab would start with empty session storage, and not come back.
  await expect.element(manage).not.toHaveAttribute('target');
  sessionStorage.clear();
  manage.element().addEventListener('click', (e) => e.preventDefault());
  await manage.click();
  expect(sessionStorage.length).toBe(1);
  sessionStorage.clear();
});

test('GitHub: a suspended installation beside a working one on the same login', async () => {
  const screen = await github(signedIn, {
    installations: [
      ...listed.installations,
      { ...paused, accountLogin: 'octo-org' },
    ],
  });

  const rows = screen.getByRole('listitem');
  await expect.poll(() => rows.elements().length).toBe(2);
  await expect.element(rows.filter({ hasText: 'Connected' })).toBeVisible();
  await expect.element(rows.filter({ hasText: 'Suspended' })).toBeVisible();
  await expect
    .element(
      screen.getByRole('link', {
        name: 'Add or change repositories on GitHub',
      }),
    )
    .toBeVisible();
});

test('GitHub: every installation suspended puts the sentence in a note and Manage first', async () => {
  const screen = await github(signedIn, { installations: [paused] });

  await expect
    .element(screen.getByRole('note'))
    .toMatchTextContent(new RegExp(unsuspend));
  await expect
    .element(screen.getByRole('link', { name: 'Manage the app on GitHub' }))
    .toHaveClass('btn-primary');
  await expectNoAxeViolations(document.body);
});

test('GitHub: one suspended beside a working one names it in the note and keeps Manage a link', async () => {
  const screen = await github(signedIn, {
    installations: [
      ...listed.installations,
      { ...paused, accountLogin: 'octo-org' },
    ],
  });

  await expect
    .element(screen.getByRole('note'))
    .toMatchTextContent(/Suspended on octo-org\.\s+The board does not read/);
  const manage = screen.getByRole('link', { name: 'Manage the app on GitHub' });
  await expect.element(manage).toBeVisible();
  await expect.element(manage).not.toHaveClass('btn-primary');
  await expect
    .element(
      screen.getByRole('link', {
        name: 'Add or change repositories on GitHub',
      }),
    )
    .toBeVisible();
  await expectNoAxeViolations(document.body);
});

test('GitHub: two working installations on one login are both listed', async () => {
  const screen = await github(signedIn, {
    installations: [
      ...listed.installations,
      { ...listed.installations[0], id: 2 },
    ],
  });

  await expect
    .poll(() => screen.getByRole('listitem').elements().length)
    .toBe(2);
});

test('GitHub: unreadable with saved installations still says so, and shows none as connected', async () => {
  const screen = await github(signedIn, {
    installationsUnavailable: true,
    installations: listed.installations,
  });

  await expect.element(screen.getByText(unreadable)).toBeVisible();
  await expect
    .element(screen.getByRole('button', { name: 'Check again' }))
    .toBeVisible();
  await expect.element(screen.getByRole('listitem')).not.toBeInTheDocument();
  await expect
    .element(screen.getByText('App installed on'))
    .not.toBeInTheDocument();
});

test('GitHub: unreadable, a stored suspension is named as the last one known', async () => {
  const nameless = { ...paused, accountLogin: '' };
  const screen = await github(
    signedIn,
    {
      installationsUnavailable: true,
      installations: [nameless, { ...nameless, id: 4 }],
    },
    { installationsUnreadable: true },
  );

  await expect.element(screen.getByText(unreadable)).toBeVisible();
  const rows = screen.getByRole('listitem');
  await expect.poll(() => rows.elements().length).toBe(2);
  await expect
    .element(rows.first())
    .toMatchTextContent(/^\s*Installation 3\s+Suspended when last checked\s*$/);
  await expect
    .element(screen.getByText('App suspended on'))
    .not.toBeInTheDocument();
});

test('GitHub: a saved suspended installation that was listed clears the unreadable message', async () => {
  const screen = await github(
    signedIn,
    { installations: [paused] },
    { installationsUnreadable: true },
  );

  await expect.element(screen.getByText('octo-paused')).toBeVisible();
  await expect.element(screen.getByText(unreadable)).not.toBeInTheDocument();
});

const again = {
  GitHub: 'Sign in again to GitHub',
  Forgejo: 'Sign in again to Forgejo',
};

test('GitHub connected: sign in again asks to come back to Settings', async () => {
  const sent = answer({});
  const screen = await github(signedIn, listed);

  const button = screen.getByRole('button', { name: again.GitHub });
  await expect.element(button).toHaveTextContent('Sign in again');
  await expect.element(button).toHaveAttribute('type', 'button');
  await button.click();

  await expect.poll(() => location.hash).toBe('#authorize');
  expect(sent).toEqual([{ returnTo: 'settings' }]);
});

test('Forgejo connected: sign in again names the same instance and no client', async () => {
  const sent = answer({});
  const screen = await forgejo(forgejoSignedIn);

  const button = screen.getByRole('button', { name: again.Forgejo });
  await expect.element(button).toHaveTextContent('Sign in again');
  await expect.element(button).toHaveAttribute('type', 'button');
  await button.click();

  await expect.poll(() => location.hash).toBe('#authorize');
  expect(sent).toEqual([
    { instanceUrl: 'https://git.example.com', returnTo: 'settings' },
  ]);
});

test('GitHub connected: offered when not installed and without the setup details', async () => {
  const screen = await github(signedIn);
  await expect
    .element(screen.getByRole('button', { name: again.GitHub }))
    .toBeVisible();

  await screen.rerender({
    settings: { ...settings, ...signedIn },
    facts: null,
    factsFailed: true,
  });
  await expect
    .element(screen.getByRole('button', { name: again.GitHub }))
    .toBeVisible();
});

test('GitHub connected: a server without a GitHub App offers no sign in again', async () => {
  const screen = await github(
    { ...signedIn, githubOAuthConfigured: false },
    listed,
  );

  await expect.element(screen.getByText('octo-org')).toBeVisible();
  // What is saved can still be removed.
  expect(screen.getByRole('button').elements()).toHaveLength(1);
  await expect
    .element(screen.getByRole('button', { name: 'Disconnect from GitHub' }))
    .toBeVisible();
});

for (const [forge, mount, status, refusal] of [
  [
    'GitHub',
    (props = {}) => github(signedIn, listed, props),
    'Connected as octo-demo',
    'GitHub could not be reached from here. Nothing was saved. Try again.',
  ],
  [
    'Forgejo',
    (props = {}) => forgejo(forgejoSignedIn, props),
    'Connected as octo-demo on git.example.com',
    'The sign-in could not be started. Nothing was changed. Try again.',
  ],
] as const) {
  test(`${forge} connected: the failed sign-in it came back from stands beside the connection`, async () => {
    answer({ hang: true });
    const screen = await mount({ error: 'It was cancelled.' });

    const alert = screen.getByRole('alert');
    await expect.element(alert).toHaveTextContent('It was cancelled.');
    await expect.element(alert).toHaveFocus();
    await expect.element(screen.getByText(status)).toBeVisible();

    await screen.getByRole('button', { name: again[forge] }).click();

    await expect.element(alert).not.toBeInTheDocument();
  });

  test(`${forge} connected: while signing in again the button is busy, and Back frees it`, async () => {
    answer({ hang: true });
    const screen = await mount();
    await screen.getByRole('button', { name: again[forge] }).click();

    const busy = screen.getByRole('button', { name: 'Signing in…' });
    await expect.element(busy).toBeDisabled();
    await expect.element(busy).toHaveAttribute('aria-busy', 'true');

    window.dispatchEvent(
      new PageTransitionEvent('pageshow', { persisted: true }),
    );

    await expect
      .element(screen.getByRole('button', { name: again[forge] }))
      .toBeEnabled();
  });

  test(`${forge} connected: a start that fails says so and keeps the connection`, async () => {
    answer({ status: 500 });
    const screen = await mount();
    await screen.getByRole('button', { name: again[forge] }).click();

    const alert = screen.getByRole('alert');
    await expect.element(alert).toHaveTextContent(refusal);
    await expect.element(alert).toHaveFocus();
    await expect.element(screen.getByText(status)).toBeVisible();
    await expect
      .element(screen.getByRole('button', { name: again[forge] }))
      .toBeEnabled();
  });

  test(`${forge} connected: on a phone the button is 44px high and leaves room beside it`, async () => {
    await page.viewport(390, 800);
    const screen = await mount();
    const button = screen.getByRole('button', { name: again[forge] });
    await expect.element(button).toBeVisible();

    const box = button.element().getBoundingClientRect();
    const row = button.element().closest('.actions')?.getBoundingClientRect();
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeLessThanOrEqual((row?.width ?? 0) / 2);
    expect(box.width).toBeGreaterThan((row?.width ?? 0) / 2 - 8);
    await page.viewport(1280, 800);
  });
}

test('Forgejo connected: the server refusal to sign in again is shown', async () => {
  answer({ status: 400, body: { error: 'clientId is the Client ID' } });
  const screen = await forgejo(forgejoSignedIn);
  await screen.getByRole('button', { name: again.Forgejo }).click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('clientId is the Client ID');
});

for (const [forge, component] of [
  ['GitHub', GitHubConnection],
  ['Forgejo', ForgejoConnection],
] as const) {
  test(`${forge}: a retry that loads the setup details keeps focus on the card`, async () => {
    const props = { settings, facts: null, factsFailed: true };
    // The two cards take the same props here, each its own slice of them.
    const screen = await render(component as typeof GitHubConnection, {
      ...props,
      onretry: async () => {
        await screen.rerender({ ...props, facts, factsFailed: false });
      },
    });

    await screen
      .getByRole('button', { name: `Try again: ${forge} setup details` })
      .click();

    await expect.element(screen.getByText('Not connected.')).toHaveFocus();
  });
}
