import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  type MockRoute,
  mockFetch,
} from '../../../../.storybook/mock-fetch.js';
import { ForgejoConnection, GitHubConnection } from './index.js';

// Disconnecting from a Connections card: the confirmation, what the person is
// told afterwards, and what the page is handed. What the answers mean is
// disconnect.test.ts.

const nothing = {
  githubOAuthConfigured: true,
  githubOAuthConnected: false,
  githubLogin: '',
  githubAppInstalled: false,
  forgejoOAuthConnected: false,
  forgejoUrl: '',
};

const signedIn = {
  ...nothing,
  githubOAuthConnected: true,
  githubLogin: 'octo-demo',
  forgejoOAuthConnected: true,
  forgejoLogin: 'octo-demo',
  forgejoUrl: 'https://git.example.com',
};

const facts = {
  refreshed: true,
  github: {
    configured: true,
    installUrl: 'https://github.com/apps/demo/installations/new',
    authorized: true,
    account: 'octo-demo',
    installations: [
      { id: 1, accountLogin: 'octo-org', saved: true, suspended: false },
    ],
    installationsUnavailable: false,
    repositoryCount: 1,
  },
  forgejo: {
    redirectUri:
      'https://board.example.com/api/v1/connections/forgejo/callback',
    scopes: ['read:user'],
    instanceUrl: '',
    clientId: '',
    linked: true,
    account: 'octo-demo',
    repositoryCount: 1,
    reachable: true,
    choices: null,
  },
};

type Forge = 'GitHub' | 'Forgejo';

let restore = () => {};
afterEach(() => {
  restore();
  vi.useRealTimers();
});

// The DELETE answer, and the settings read after it.
function answer(del: Omit<MockRoute, 'match'>, after: object = nothing) {
  const sent: string[] = [];
  restore = mockFetch([
    // The GitHub App card above the sign-in reads its own status; it is not
    // a disconnect, so it must not count as one.
    { match: /\/api\/v1\/connections\/github\/app$/, hang: true },
    {
      match: /\/api\/v1\/connections\//,
      status: 204,
      onCall: () => sent.push('DELETE'),
      ...del,
    },
    { match: /\/api\/v1\/settings/, body: after },
  ]);
  return sent;
}

// The card as the page holds it: what comes back replaces its settings.
async function card(forge: Forge, settings: object = signedIn, over = {}) {
  const component = (
    forge === 'GitHub' ? GitHubConnection : ForgejoConnection
  ) as typeof GitHubConnection;
  const seen: { kind: string; revokeUnconfirmed?: boolean }[] = [];
  const busy: boolean[] = [];
  const props = {
    settings: settings as typeof signedIn,
    facts,
    onbusy: (value: boolean) => busy.push(value),
    ondisconnected: async (result: {
      kind: string;
      settings?: unknown;
      revokeUnconfirmed?: boolean;
    }) => {
      seen.push(result);
      if (result.settings)
        await screen.rerender({
          ...props,
          settings: result.settings as typeof signedIn,
        });
    },
    ...over,
  };
  const screen = await render(component, props);
  return { screen, seen, busy };
}

const button = (screen: Awaited<ReturnType<typeof render>>, name: string) =>
  screen.getByRole('button', { name, exact: true });

type Screen = Awaited<ReturnType<typeof card>>['screen'];

// Opens the confirmation and gets past the double-click guard.
async function arm(screen: Screen, forge: Forge) {
  vi.useFakeTimers({ toFake: ['Date'] });
  await button(screen, `Disconnect from ${forge}`).click();
  const confirm = button(screen, `Confirm disconnect from ${forge}`);
  await expect.element(confirm).toHaveFocus();
  vi.setSystemTime(Date.now() + 500);
  return confirm;
}

for (const forge of ['GitHub', 'Forgejo'] as const) {
  const kept =
    forge === 'GitHub'
      ? { githubOAuthConnected: true }
      : { forgejoOAuthConnected: true };
  const beside = `Sign in again to ${forge}`;

  test(`${forge}: Disconnect is there only when something is saved`, async () => {
    const { screen } = await card(forge, nothing);
    await expect
      .element(button(screen, `Disconnect from ${forge}`))
      .not.toBeInTheDocument();
    await screen.unmount();

    const saved = await card(forge, { ...nothing, ...kept });
    await expect
      .element(button(saved.screen, `Disconnect from ${forge}`))
      .toHaveTextContent('Disconnect');
    await expect.element(button(saved.screen, beside)).toBeVisible();
  });

  test(`${forge}: confirming is described, focused, and can be cancelled`, async () => {
    const sent = answer({});
    const { screen } = await card(forge);
    await button(screen, `Disconnect from ${forge}`).click();

    const confirm = button(screen, `Confirm disconnect from ${forge}`);
    await expect.element(confirm).toHaveFocus();
    await expect.element(confirm).toHaveTextContent('Confirm disconnect');
    await expect.element(confirm).toHaveAccessibleDescription(/This unlinks /);
    await expect
      .element(button(screen, `Sign in again to ${forge}`))
      .toBeVisible();

    await button(screen, `Cancel disconnect from ${forge}`).click();
    await expect
      .element(button(screen, `Disconnect from ${forge}`))
      .toHaveFocus();
    await expect
      .element(screen.getByText(/This unlinks /))
      .not.toBeInTheDocument();

    await button(screen, `Disconnect from ${forge}`).click();
    await userEvent.keyboard('{Escape}');
    await expect
      .element(button(screen, `Disconnect from ${forge}`))
      .toHaveFocus();
    expect(sent).toEqual([]);
  });

  test(`${forge}: a double click does not confirm`, async () => {
    const sent = answer({});
    const { screen } = await card(forge);
    vi.useFakeTimers({ toFake: ['Date'] });
    await button(screen, `Disconnect from ${forge}`).click();
    const confirm = button(screen, `Confirm disconnect from ${forge}`);
    await confirm.click();
    expect(sent).toEqual([]);

    vi.setSystemTime(Date.now() + 500);
    await confirm.click();
    await expect.poll(() => sent).toEqual(['DELETE']);
  });

  test(`${forge}: while disconnecting it stays busy and nothing else can be pressed`, async () => {
    answer({ hang: true });
    const { screen, busy } = await card(forge);
    await (await arm(screen, forge)).click();

    const working = button(screen, 'Disconnecting…');
    await expect.element(working).toHaveAttribute('aria-busy', 'true');
    await expect.element(working).toHaveFocus();
    await expect
      .element(button(screen, `Cancel disconnect from ${forge}`))
      .toBeDisabled();
    expect(
      button(screen, `Sign in again to ${forge}`).element().closest('[inert]'),
    ).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    await expect.element(working).toBeVisible();
    expect(busy).toEqual([true]);
  });

  test(`${forge}: disconnected, with focus on what the card now says`, async () => {
    const sent = answer({});
    const { screen, seen, busy } = await card(forge);
    await (await arm(screen, forge)).click();

    await expect.element(screen.getByText('Not connected.')).toHaveFocus();
    expect(sent).toEqual(['DELETE']);
    expect(seen).toMatchObject([{ kind: 'removed', revokeUnconfirmed: false }]);
    expect(busy).toEqual([true, false]);
    await expect
      .element(screen.getByText(/did not confirm/))
      .not.toBeInTheDocument();
  });

  test(`${forge}: a failure is announced, and Disconnect is offered again`, async () => {
    answer({ status: 500, body: { error: 'x' } }, signedIn);
    const { screen } = await card(forge);
    await (await arm(screen, forge)).click();

    const alert = screen.getByRole('alert');
    await expect
      .element(alert)
      .toHaveTextContent('Could not disconnect. Try again.');
    await expect.element(alert).toHaveFocus();
    await button(screen, `Disconnect from ${forge}`).click();
    await expect.element(alert).not.toBeInTheDocument();
  });

  test(`${forge}: on a phone each button is a 44px row of its own while confirming`, async () => {
    await page.viewport(390, 800);
    const { screen } = await card(forge);
    await button(screen, `Disconnect from ${forge}`).click();

    const boxes = [
      `Sign in again to ${forge}`,
      `Confirm disconnect from ${forge}`,
      `Cancel disconnect from ${forge}`,
    ].map((name) => button(screen, name).element().getBoundingClientRect());
    for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
    expect(new Set(boxes.map((b) => Math.round(b.width))).size).toBe(1);
    expect(boxes[1].top).toBeGreaterThanOrEqual(boxes[0].bottom);
    expect(boxes[2].top).toBeGreaterThanOrEqual(boxes[1].bottom);
    await page.viewport(1280, 800);
  });

  // The page is saving, or disconnecting the other forge.
  test(`${forge}: while the page is writing, nothing can be disconnected`, async () => {
    const { screen } = await card(forge, signedIn, { blocked: true });
    await expect
      .element(button(screen, `Disconnect from ${forge}`))
      .toBeDisabled();
  });

  // Leaving for the forge would lose what the other write has to say.
  test(`${forge}: while the page is writing, no sign-in can start`, async () => {
    for (const [settings, name] of [
      [signedIn, `Sign in again to ${forge}`],
      [nothing, `Connect ${forge}`],
    ] as const) {
      const { screen } = await card(forge, settings, { blocked: true });
      await expect.element(button(screen, name)).toBeDisabled();
      await screen.unmount();
    }
  });

  test(`${forge}: a confirmation left open cannot be confirmed while the page is writing`, async () => {
    const sent = answer({});
    const props = {
      settings: signedIn,
      facts,
    };
    const component = (
      forge === 'GitHub' ? GitHubConnection : ForgejoConnection
    ) as typeof GitHubConnection;
    const screen = await render(component, props);
    await button(screen, `Disconnect from ${forge}`).click();

    await screen.rerender({ ...props, blocked: true });

    await expect
      .element(button(screen, `Confirm disconnect from ${forge}`))
      .toBeDisabled();
    await expect
      .element(button(screen, `Cancel disconnect from ${forge}`))
      .toBeEnabled();
    expect(sent).toEqual([]);
  });

  test(`${forge}: the repeats of a held Enter press nothing`, async () => {
    const { screen } = await card(forge);
    await button(screen, `Disconnect from ${forge}`).click();
    const confirm = button(screen, `Confirm disconnect from ${forge}`);
    await expect.element(confirm).toHaveFocus();

    const press = (repeat: boolean) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        repeat,
        bubbles: true,
        cancelable: true,
      });
      confirm.element().dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(press(true)).toBe(true);
    expect(press(false)).toBe(false);
  });

  test(`${forge}: Escape elsewhere on the page leaves the confirmation open`, async () => {
    const { screen } = await card(forge);
    await button(screen, `Disconnect from ${forge}`).click();
    const confirm = button(screen, `Confirm disconnect from ${forge}`);
    await expect.element(confirm).toHaveFocus();

    (confirm.element() as HTMLElement).blur();
    await userEvent.keyboard('{Escape}');

    await expect.element(confirm).toBeVisible();
  });

  test(`${forge}: a failure is dropped once nothing is saved`, async () => {
    answer({ status: 500 }, signedIn);
    const props = { settings: signedIn, facts };
    const component = (
      forge === 'GitHub' ? GitHubConnection : ForgejoConnection
    ) as typeof GitHubConnection;
    const screen = await render(component, props);
    await (await arm(screen, forge)).click();
    await expect.element(screen.getByRole('alert')).toBeVisible();

    await screen.rerender({ ...props, settings: nothing });

    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
  });

  test(`${forge}: none of the buttons submits the form around it`, async () => {
    const { screen } = await card(forge);
    const only = () => screen.container.querySelectorAll('button');
    for (const b of only()) expect(b.type).toBe('button');
    await button(screen, `Disconnect from ${forge}`).click();
    for (const b of only()) expect(b.type).toBe('button');
  });
}

const warning =
  /The GitHub link was removed, but GitHub did not confirm the revocation\./;

test('GitHub: an unconfirmed revocation is said where it was already listening', async () => {
  answer({ status: 200, body: { revoked: false } });
  const { screen, seen } = await card('GitHub');
  const region = screen.getByRole('status').first();
  await expect.element(region).toHaveTextContent('');
  const before = region.element();

  await (await arm(screen, 'GitHub')).click();

  await expect.element(region).toMatchTextContent(warning);
  await expect
    .element(region)
    .toMatchTextContent(
      /Revoke the app yourself under GitHub's Settings, Applications, Authorized GitHub Apps\./,
    );
  expect(region.element()).toBe(before);
  expect(seen).toMatchObject([{ revokeUnconfirmed: true }]);

  // Starting to connect again leaves it behind.
  restore();
  answer({ hang: true });
  restore = mockFetch([{ match: /\/api\/v1\/connections\//, hang: true }]);
  await button(screen, 'Connect GitHub').click();
  await expect.element(screen.getByText(warning)).not.toBeInTheDocument();
});

// The page found a disconnect had happened after all.
test('GitHub: the page can say the revocation is unconfirmed', async () => {
  const screen = await render(GitHubConnection, {
    settings: nothing,
    facts,
    unconfirmed: true,
  });

  await expect.element(screen.getByText(warning)).toBeVisible();
});

// Enter in a field is not stopped by the inert button beside it.
test('Forgejo: Enter in a sign-in field starts nothing while the page is writing', async () => {
  const sent: string[] = [];
  restore = mockFetch([
    {
      match: /\/api\/v1\/connections\//,
      body: { authorizeUrl: '#authorize' },
      onCall: () => sent.push('sign-in'),
    },
  ]);
  const { screen } = await card(
    'Forgejo',
    { ...nothing, forgejoUrl: 'https://git.example.com' },
    { blocked: true },
  );

  await screen.getByLabelText('Client ID').fill('demo-client');
  await userEvent.keyboard('{Enter}');

  expect(sent).toEqual([]);
});

// What a disconnect leaves behind: the address and the Client ID.
const kept = { ...nothing, forgejoUrl: 'https://git.example.com' };
const keptFacts = {
  ...facts,
  forgejo: {
    ...facts.forgejo,
    instanceUrl: 'https://git.example.com',
    clientId: 'demo-client',
    linked: false,
    account: '',
  },
};

test('Forgejo: disconnecting leaves the form ready to connect again', async () => {
  answer({}, kept);
  const sent: unknown[] = [];
  const { screen } = await card('Forgejo', signedIn, {
    facts: { ...keptFacts, forgejo: { ...keptFacts.forgejo, linked: true } },
  });
  await (await arm(screen, 'Forgejo')).click();

  await expect
    .element(screen.getByLabelText('Instance address'))
    .toHaveValue('https://git.example.com');
  await expect
    .element(screen.getByLabelText('Client ID'))
    .toHaveValue('demo-client');
  await expect
    .element(button(screen, 'Disconnect from Forgejo'))
    .not.toBeInTheDocument();

  restore();
  restore = mockFetch([
    {
      match: /\/api\/v1\/connections\//,
      body: { authorizeUrl: '#authorize' },
      onCall: (body) => sent.push(JSON.parse(String(body))),
    },
  ]);
  await button(screen, 'Connect Forgejo').click();

  await expect
    .poll(() => sent)
    .toMatchObject([
      { instanceUrl: 'https://git.example.com', clientId: 'demo-client' },
    ]);
});

test('Forgejo: the kept Client ID can be replaced, and only that is unsaved', async () => {
  const pending: boolean[] = [];
  const { screen } = await card('Forgejo', kept, {
    facts: keptFacts,
    onpending: (value: boolean) => pending.push(value),
  });
  const client = screen.getByLabelText('Client ID');
  await expect.element(client).toHaveValue('demo-client');
  expect(pending.at(-1)).toBe(false);

  await client.fill('other-client');

  await expect.element(client).toHaveValue('other-client');
  await expect.poll(() => pending.at(-1)).toBe(true);
});

test('GitHub: with no login known "Connected" is said once', async () => {
  const { screen } = await card(
    'GitHub',
    { ...signedIn, githubLogin: '' },
    { facts: { ...facts, github: { ...facts.github, account: '' } } },
  );

  await expect.element(screen.getByText('octo-org')).toBeVisible();
  expect(
    screen.getByText('Connected', { exact: true }).elements(),
  ).toHaveLength(1);
});

test('Forgejo: only the confirmation says the grant cannot be revoked', async () => {
  const { screen } = await card('Forgejo');
  const note = screen.getByText(/Forge Board cannot revoke access/);
  await expect.element(note).not.toBeInTheDocument();
  await button(screen, 'Disconnect from Forgejo').click();
  await expect.element(note).toBeVisible();
});

test('GitHub: an installation alone offers no Disconnect', async () => {
  const { screen } = await card('GitHub', {
    ...nothing,
    githubAppInstalled: true,
  });
  await expect
    .element(button(screen, 'Disconnect from GitHub'))
    .not.toBeInTheDocument();
});

test('GitHub: the confirmation follows the sign-in opt-in as it is changed', async () => {
  restore = mockFetch([
    { match: /\/api\/v1\/connections\/github\/app$/, hang: true },
    { match: /sign-in/, status: 204 },
  ]);
  const { screen } = await card('GitHub', {
    ...signedIn,
    githubSignInEnabled: false,
  });
  const lost = screen.getByText(/you can't sign in with GitHub/);
  await button(screen, 'Disconnect from GitHub').click();
  await expect.element(lost).not.toBeInTheDocument();

  await screen.getByRole('checkbox', { name: /Allow signing in/ }).click();

  await expect.element(lost).toBeVisible();
});
