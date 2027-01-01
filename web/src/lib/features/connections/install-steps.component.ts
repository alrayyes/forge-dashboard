import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { AXE_TAGS } from '#lib/dialogs/dialog-axe.js';
import { GitHubConnection } from './index.js';

// The step list the GitHub card shows until the App is installed.

afterEach(() => sessionStorage.clear());

const settings = {
  githubOAuthConfigured: true,
  githubOAuthConnected: true,
  githubLogin: 'octo-demo',
  githubAppInstalled: false,
  forgejoOAuthConnected: false,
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
  screen.getByRole('list', { name: 'Setup, step 2 of 2' });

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
  await expect.poll(() => items.elements().length).toBe(2);
  await expect
    .element(items.nth(0))
    .toMatchTextContent(/Set up the app\s+\(done\)/);
  await expect.element(items.nth(1)).toHaveAttribute('aria-current', 'step');
  await expect
    .element(items.nth(1))
    .toMatchTextContent(/Install the app\s+Next/);
  await expect
    .element(
      screen.getByRole('group', { name: 'The board has nothing to read yet' }),
    )
    .toMatchTextContent(
      /Install the app on the account or organisation whose repositories you want on the board\./,
    );
  await expect
    .element(screen.getByRole('link', { name: /Install on an organization/ }))
    .toHaveAttribute(
      'href',
      '/help/install-the-github-app#install-on-an-organization',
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
    .element(steps(screen).getByRole('listitem').nth(1))
    .toMatchTextContent(/Install the app\s+Waiting for an owner/);
  await expect
    .element(screen.getByRole('button', { name: 'Check again' }))
    .toBeVisible();
  await expect.element(screen.getByRole('group')).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole('link', { name: /Install/ }))
    .not.toBeInTheDocument();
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

    await expect
      .element(screen.getByText(/Linked GitHub account/))
      .toBeVisible();
    await expect
      .element(screen.getByRole('list', { name: /Setup, step/ }))
      .not.toBeInTheDocument();
  });
}

test('a saved installation keeps the plain install link', async () => {
  const screen = await card({ githubAppInstalled: true });

  await expect
    .element(screen.getByRole('link', { name: 'Install the app' }))
    .not.toHaveClass('btn');
});
