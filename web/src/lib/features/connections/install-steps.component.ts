import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { AXE_TAGS } from '#lib/dialog-axe.js';
import { GitHubConnection } from './index.js';

// The step list the GitHub card shows until the App is installed.

afterEach(() => sessionStorage.clear());

const settings = {
  githubOAuthConfigured: true,
  githubOAuthConnected: true,
  githubLogin: 'octo-demo',
  githubTokenSet: false,
  githubAppInstalled: false,
  githubUsername: '',
  forgejoOAuthConnected: false,
  forgejoUsername: '',
  forgejoUrl: '',
};

const facts = {
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo/installations/new',
    account: '',
    installations: [] as {
      id: number;
      accountLogin: string;
      saved: boolean;
      suspended: boolean;
    }[],
    installationsUnavailable: false,
  },
};

const card = (over = {}, factsOver = {}, props = {}) =>
  render(GitHubConnection, {
    settings: { ...settings, ...over },
    facts: { github: { ...facts.github, ...factsOver } } as never,
    ...props,
  });

type Screen = Awaited<ReturnType<typeof card>>;
const steps = (screen: Screen) =>
  screen.getByRole('list', { name: 'Setup, step 3 of 3' });

async function expectNoAxeViolations(node: Element) {
  const result = await axe.run(node, {
    runOnly: { type: 'tag', values: AXE_TAGS },
  });
  expect(result.violations).toEqual([]);
}

test('not installed: install is the next step, under a warning, as the solid button', async () => {
  const screen = await card();

  await expect.element(steps(screen)).toHaveAttribute('role', 'list');
  const items = steps(screen).getByRole('listitem');
  await expect.poll(() => items.elements().length).toBe(3);
  await expect
    .element(items.nth(0))
    .toMatchTextContent(/Set up the app\s+\(done\)/);
  await expect
    .element(items.nth(1))
    .toMatchTextContent(/Sign in with GitHub\s+\(done\)/);
  await expect.element(items.nth(2)).toHaveAttribute('aria-current', 'step');
  await expect
    .element(items.nth(2))
    .toMatchTextContent(/Install the app\s+Next/);
  await expect
    .element(screen.getByRole('note'))
    .toMatchTextContent(
      /The app is not installed yet\.\s+Until it is, the board sees public repositories only\./,
    );
  const install = screen.getByRole('link', {
    name: 'Install the app on GitHub',
  });
  await expect.element(install).toHaveClass('btn', 'btn-primary');
  await expect
    .element(install)
    .toHaveAttribute('href', facts.github.installUrl);
  await expectNoAxeViolations(screen.container);
});

test('waiting for an owner: the step says so, with no warning and no install link', async () => {
  const screen = await card({}, {}, { installRequested: true });

  await expect
    .element(steps(screen).getByRole('listitem').nth(2))
    .toMatchTextContent(/Install the app\s+Waiting for an owner/);
  await expect
    .element(screen.getByRole('button', { name: 'Check again' }))
    .toBeVisible();
  await expect.element(screen.getByRole('note')).not.toBeInTheDocument();
  await expect.element(screen.getByRole('link')).not.toBeInTheDocument();
  await expectNoAxeViolations(screen.container);
});

const installed = { id: 1, accountLogin: 'octo-org', saved: true };
const noList = [
  ['sign-in not set up', { githubOAuthConfigured: false }, {}, {}],
  ['a saved installation', { githubAppInstalled: true }, {}, {}],
  ['installations unreadable', {}, { installationsUnavailable: true }, {}],
  ['setup details failed', {}, {}, { factsFailed: true }],
  ['came back unreadable', {}, {}, { installationsUnreadable: true }],
  ['setup details not loaded', {}, {}, { facts: null }],
  [
    'installed',
    {},
    { installations: [{ ...installed, suspended: false }] },
    {},
  ],
  ['suspended', {}, { installations: [{ ...installed, suspended: true }] }, {}],
] as const;

for (const [name, over, factsOver, props] of noList) {
  test(`no step list: ${name}`, async () => {
    const screen = await card(over, factsOver, props);

    await expect.element(screen.getByText(/connected/i).first()).toBeVisible();
    await expect
      .element(screen.getByRole('list', { name: /Setup, step/ }))
      .not.toBeInTheDocument();
  });
}

const signedOut = { githubOAuthConnected: false, githubLogin: '' };

test('not connected: sign in is the next step, with Connect GitHub as the solid button', async () => {
  const screen = await card(signedOut);

  const list = screen.getByRole('list', { name: 'Setup, step 2 of 3' });
  const items = list.getByRole('listitem');
  await expect.poll(() => items.elements().length).toBe(3);
  await expect
    .element(items.nth(0))
    .toMatchTextContent(/Set up the app\s+\(done\)/);
  await expect.element(items.nth(1)).toHaveAttribute('aria-current', 'step');
  await expect
    .element(items.nth(1))
    .toMatchTextContent(/Sign in with GitHub\s+Next/);
  await expect
    .element(items.nth(2))
    .toMatchTextContent(/Install the app\s+\(not done yet\)/);
  await expect.element(items.nth(2)).not.toHaveAttribute('aria-current');
  await expect
    .element(
      screen.getByText(
        'Sign in with GitHub, then install the app on your account or organisation so the board can read your repositories.',
      ),
    )
    .toBeVisible();
  await expect
    .element(screen.getByRole('button', { name: 'Connect GitHub' }))
    .toBeVisible();
  await expect.element(screen.getByRole('note')).not.toBeInTheDocument();
  await expectNoAxeViolations(screen.container);
});

const noListSignedOut = [
  ['sign-in not set up', { githubOAuthConfigured: false }],
  ['a saved installation', { githubAppInstalled: true }],
] as const;

for (const [name, over] of noListSignedOut) {
  test(`not connected, no step list: ${name}`, async () => {
    const screen = await card({ ...signedOut, ...over });

    await expect
      .element(screen.getByText(/not (connected|signed in)/i))
      .toBeVisible();
    await expect
      .element(screen.getByRole('list', { name: /Setup, step/ }))
      .not.toBeInTheDocument();
  });
}

test('a saved token does not hide the steps: nothing reads with it', async () => {
  const screen = await card({ ...signedOut, githubTokenSet: true });

  await expect
    .element(screen.getByRole('list', { name: 'Setup, step 2 of 3' }))
    .toBeVisible();
});

test('a saved installation keeps the plain install link', async () => {
  const screen = await card({ githubAppInstalled: true });

  await expect
    .element(screen.getByRole('link', { name: 'Install the app' }))
    .not.toHaveClass('btn');
});
