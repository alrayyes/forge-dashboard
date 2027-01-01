import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { AXE_TAGS } from '#lib/dialogs/dialog-axe.js';
import { GitHubAppCard } from './index.js';

// The GitHub App section of the Connections card: what it says about the app
// and what pressing Remove sends. What the answers mean is github-app.test.ts.

const app = {
  active: true,
  appId: 42,
  clientId: 'Iv1.demo',
  slug: 'demo-forge-board',
  name: 'demo-forge-board',
  owner: 'octo-demo',
  settingsUrl: 'https://github.com/apps/demo-forge-board',
  missingPermissions: null,
  webhook: 'unmanaged',
};

const status = (over = {}) => ({
  app,
  canSave: true,
  savedUnreadable: false,
  publicAddress: true,
  urls: { homepage: '', callback: '', setup: '' },
  replacement: null,
  ...over,
});

let restore = () => {};
// What a PUT carried, in order.
let sent: unknown[] = [];
afterEach(() => {
  restore();
  sent = [];
  vi.useRealTimers();
});

function requestUrl(input: RequestInfo | URL): URL {
  const raw =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  return new URL(raw, location.href);
}

type WriteAnswer = { status?: number; body?: unknown; hang?: boolean };

function writeAnswer(write?: WriteAnswer): Promise<Response> {
  if (write?.hang) return new Promise<Response>(() => {});
  return Promise.resolve(
    new Response(JSON.stringify(write?.body ?? {}), {
      status: write?.status ?? 200,
    }),
  );
}

// GET answers `read`; DELETE answers `del` (a change around the status).
function server(read: unknown, del?: WriteAnswer) {
  const methods: string[] = [];
  const original = window.fetch;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (requestUrl(input).pathname !== '/api/v1/connections/github/app')
      return original(input, init);
    const method = init?.method ?? 'GET';
    methods.push(method);
    if (method === 'PUT') sent.push(JSON.parse(String(init?.body)));
    if (method === 'DELETE' || method === 'PUT') return writeAnswer(del);
    return Promise.resolve(new Response(JSON.stringify(read), { status: 200 }));
  }) as unknown as typeof fetch;
  restore = () => {
    window.fetch = original;
  };
  return methods;
}

const change = (s: unknown) => ({
  status: s,
  signInRemoved: false,
  revoked: null,
});
const button = (screen: Awaited<ReturnType<typeof render>>, name: string) =>
  screen.getByRole('button', { name, exact: true });

test('a saved app is named and links to GitHub', async () => {
  server(status());
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText('demo-forge-board').first())
    .toBeVisible();
  const link = screen.getByRole('link', { name: /App settings on GitHub/ });
  await expect
    .element(link)
    .toHaveAttribute('href', 'https://github.com/apps/demo-forge-board');
  await expect.element(link).toHaveAttribute('target', '_blank');
  await expect.element(link).toMatchTextContent(/opens in a new tab/);
  await expect.element(button(screen, 'Remove saved app')).toBeVisible();
  await expect
    .element(screen.getByText(/GitHub App saves on its own/))
    .toBeVisible();
  await expect
    .element(screen.getByText(/token fields/))
    .not.toBeInTheDocument();
});

test('with no app, and nothing to create one with, it says why and offers nothing', async () => {
  server(status({ app: null, canSave: false }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/can't keep an app's secrets/))
    .toBeVisible();
  await expect.element(screen.getByRole('button')).not.toBeInTheDocument();
});

const PEM =
  '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----';
const field = (screen: Awaited<ReturnType<typeof render>>, name: string) =>
  screen.getByLabelText(name, { exact: true });

async function fill(
  screen: Awaited<ReturnType<typeof render>>,
  over: Partial<Record<string, string>> = {},
) {
  const v = {
    'App ID': '42',
    'Client ID': 'Iv1.demo',
    'Client secret': 'shh',
    'Private key': PEM,
    ...over,
  };
  for (const [name, value] of Object.entries(v)) {
    // Only replacing and retrying ask for the App ID.
    if (name === 'App ID' && !field(screen, name).query()) continue;
    if (value) await field(screen, name).fill(value);
  }
}

test('an existing app is entered without an App ID (#8409)', async () => {
  server(status({ app: null }));
  const screen = await render(GitHubAppCard, {});
  await enter(screen);

  await expect.element(field(screen, 'Client ID')).toBeVisible();
  await expect.element(field(screen, 'App ID')).not.toBeInTheDocument();
  await expect
    .element(screen.getByText(/reads the App ID, name and permissions/))
    .toBeVisible();
  await expectNoViolations();
});

test('a saved app says what was read from GitHub (#8409)', async () => {
  server(status({ app: { ...app, missingPermissions: [] } }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/Read from GitHub/))
    .toHaveTextContent(
      'Read from GitHub: App ID 42, slug demo-forge-board. The app asks for every permission the board needs.',
    );
  await expectNoViolations();
});

test('permissions that could not be checked are not claimed (#8409)', async () => {
  server(status({ app: { ...app, slug: '', missingPermissions: null } }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/Read from GitHub/))
    .toHaveTextContent('Read from GitHub: App ID 42.');
});

for (const [opener, setup] of [
  ['Replace secret or key', {}],
  ['Try the webhook again', { webhook: 'not_set' }],
] as const) {
  test(`removing the app forgets an open "${opener}" form (#8409)`, async () => {
    server(status({ app: { ...app, ...setup } }), {
      body: change(status({ app: null })),
    });
    const screen = await render(GitHubAppCard, {});
    await button(screen, opener).click();
    vi.useFakeTimers({ toFake: ['Date'] });
    await button(screen, 'Remove saved app').click();
    vi.setSystemTime(Date.now() + 500);
    await button(screen, 'Confirm removal').click();
    await enter(screen);

    await expect
      .element(screen.getByRole('heading', { name: 'Enter an existing app' }))
      .toBeVisible();
    await expect.element(field(screen, 'App ID')).not.toBeInTheDocument();
  });
}

test('with no app it explains the two ways to get one', async () => {
  server(status({ app: null }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/GitHub App that you own/))
    .toBeVisible();
});

const enterButton = (screen: Awaited<ReturnType<typeof render>>) =>
  button(screen, 'Enter an existing app instead');
const enter = (screen: Awaited<ReturnType<typeof render>>) =>
  enterButton(screen).click();

test('with no app only the create form shows, with a way to enter an existing app (#5342)', async () => {
  const methods = server(status({ app: null }));
  const screen = await render(GitHubAppCard, {});

  await expect.element(button(screen, 'Create a GitHub App')).toBeVisible();
  await expect.element(enterButton(screen)).toBeVisible();
  await expect.element(field(screen, 'Client ID')).not.toBeInTheDocument();
  await expect
    .element(button(screen, 'Save GitHub App'))
    .not.toBeInTheDocument();
  expect(methods).toEqual(['GET']);
});

test('Enter an existing app instead swaps the forms, and Cancel brings the create form back', async () => {
  await page.viewport(390, 844);
  const methods = server(status({ app: null }));
  const screen = await render(GitHubAppCard, {});

  await enter(screen);

  await expect
    .element(screen.getByRole('heading', { name: 'Enter an existing app' }))
    .toHaveFocus();
  await expect.element(field(screen, 'Client ID')).toBeVisible();
  await expect
    .element(button(screen, 'Create a GitHub App'))
    .not.toBeInTheDocument();
  await expect.element(enterButton(screen)).not.toBeInTheDocument();
  await expectNoViolations();

  await field(screen, 'Client secret').fill('typed');
  await button(screen, 'Cancel: enter an existing app').click();
  await expect.element(button(screen, 'Create a GitHub App')).toBeVisible();
  await expect.element(field(screen, 'Client ID')).not.toBeInTheDocument();
  await expect.element(enterButton(screen)).toHaveFocus();
  await expectNoViolations();

  // What was typed is forgotten with the form.
  await enter(screen);
  await expect.element(field(screen, 'Client secret')).toHaveValue('');
  await userEvent.keyboard('{Escape}');
  expect(methods).toEqual(['GET']);
});

test('both forms pass axe at phone, tablet and desktop widths', async () => {
  for (const width of [390, 768, 1280]) {
    await page.viewport(width, 900);
    server(status({ app: null }));
    const screen = await render(GitHubAppCard, {});
    await expectNoViolations();
    await enter(screen);
    await expect.element(field(screen, 'Client ID')).toBeVisible();
    await expectNoViolations();
    // No sideways scrolling at any width.
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    await screen.unmount();
    restore();
  }
});

test('with no app a form offers to enter the one the owner has', async () => {
  const methods = server(status({ app: null }));
  const screen = await render(GitHubAppCard, {});
  await enter(screen);

  await expect.element(field(screen, 'Client ID')).toBeVisible();
  expect(methods).toEqual(['GET']);
  await expect
    .element(field(screen, 'Client secret'))
    .toHaveAttribute('type', 'password');
  // A key is several lines, which a one-line input would flatten.
  await expect
    .element(field(screen, 'Private key'))
    .toHaveProperty('tagName', 'TEXTAREA');
  await expect
    .element(field(screen, 'Client secret'))
    .toHaveAccessibleDescription(/only shows when you sign in/);
  await expect.element(button(screen, 'Save GitHub App')).toBeEnabled();
});

test('an empty form marks each field, sends nothing and focuses the first', async () => {
  const methods = server(status({ app: null }));
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await button(screen, 'Save GitHub App').click();

  const id = field(screen, 'Client ID');
  await expect.element(id).toHaveAttribute('aria-invalid', 'true');
  await expect.element(id).toHaveAccessibleDescription(/Enter the Client ID/);
  await expect.element(id).toHaveFocus();
  await expect
    .element(field(screen, 'Client secret'))
    .toHaveAccessibleDescription(/Enter the client secret/);
  expect(methods).toEqual(['GET']);

  await id.fill('4');
  await expect.element(id).not.toHaveAttribute('aria-invalid');
});

test('Enter in a field saves the app and does not submit the page', async () => {
  const submitted: Event[] = [];
  const stop = (e: Event) => {
    submitted.push(e);
    e.preventDefault();
  };
  document.addEventListener('submit', stop);
  try {
    const methods = server(status({ app: null }), {
      body: change(status()),
    });
    const screen = await render(GitHubAppCard, {});
    await enter(screen);
    await fill(screen);
    await field(screen, 'Client ID').click();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => methods).toEqual(['GET', 'PUT']);
    expect(submitted).toEqual([]);
  } finally {
    document.removeEventListener('submit', stop);
  }
});

test('saving sends the details, shows the app and forgets the secrets', async () => {
  const busy: boolean[] = [];
  const methods = server(status({ app: null }), {
    body: { ...change(status()), signInRemoved: false },
  });
  const screen = await render(GitHubAppCard, {
    onbusy: (b: boolean) => busy.push(b),
  });
  await enter(screen);
  await fill(screen);
  await button(screen, 'Save GitHub App').click();

  await expect.poll(() => methods).toEqual(['GET', 'PUT']);
  expect(sent).toEqual([
    {
      clientId: 'Iv1.demo',
      clientSecret: 'shh',
      privateKey: PEM,
      webhook: false,
    },
  ]);
  await expect
    .element(screen.getByText('demo-forge-board').first())
    .toBeVisible();
  await expect
    .element(screen.getByText(/Saved demo-forge-board. It is in effect now/))
    .toBeVisible();
  await expect
    .element(screen.getByRole('heading', { name: 'GitHub App' }))
    .toHaveFocus();
  expect(busy).toEqual([true, false]);
  // Nothing typed is left in the page.
  expect(document.body.innerHTML).not.toContain('shh');
  expect(document.body.innerHTML).not.toContain('BEGIN RSA');
  await expect
    .element(screen.getByLabelText('Client secret'))
    .not.toBeInTheDocument();
});

test('a refused field is marked beside it and what was typed stays', async () => {
  server(status({ app: null }), {
    status: 400,
    body: {
      error: 'The private key does not belong to this App ID.',
      field: 'privateKey',
    },
  });
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await fill(screen);
  await button(screen, 'Save GitHub App').click();

  const key = field(screen, 'Private key');
  await expect.element(key).toHaveAttribute('aria-invalid', 'true');
  await expect
    .element(key)
    .toHaveAccessibleDescription(/does not belong to this App ID/);
  await expect.element(key).toHaveFocus();
  await expect.element(key).toHaveValue(PEM);
  await expect.element(button(screen, 'Save GitHub App')).toBeEnabled();
});

test('a lost or failed save says it may already be in effect', async () => {
  server(status({ app: null }), { status: 500, body: { error: 'x' } });
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await fill(screen);
  await button(screen, 'Save GitHub App').click();

  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/may already be saved and in effect/);
  await expect.element(screen.getByRole('alert')).toHaveFocus();
});

test('the secrets are not offered to a password manager', async () => {
  server(status({ app: null }));
  const screen = await render(GitHubAppCard, {});
  await enter(screen);

  await expect
    .element(field(screen, 'Client secret'))
    .toHaveAttribute('autocomplete', 'new-password');
  await expect
    .element(field(screen, 'Private key'))
    .toHaveAttribute('autocomplete', 'new-password');
});

test('a failed save that may have applied forgets the secrets, a refusal keeps them', async () => {
  server(status({ app: null }), { status: 500, body: { error: 'x' } });
  const lost = await render(GitHubAppCard, {});
  await enter(lost);
  await fill(lost);
  await button(lost, 'Save GitHub App').click();
  await expect.element(lost.getByRole('alert')).toBeVisible();
  await expect.element(field(lost, 'Client secret')).toHaveValue('');
  await expect.element(field(lost, 'Private key')).toHaveValue('');
  await expect.element(field(lost, 'Client ID')).toHaveValue('Iv1.demo');
  await lost.unmount();

  server(status({ app: null }), { status: 502, body: { error: 'x' } });
  const refused = await render(GitHubAppCard, {});
  await enter(refused);
  await fill(refused);
  await button(refused, 'Save GitHub App').click();
  await expect.element(refused.getByRole('alert')).toBeVisible();
  await expect.element(field(refused, 'Client secret')).toHaveValue('shh');
  await expect.element(field(refused, 'Private key')).toHaveValue(PEM);
});

test('GitHub being unreachable says nothing was saved', async () => {
  server(status({ app: null }), { status: 502, body: { error: 'x' } });
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await fill(screen);
  await button(screen, 'Save GitHub App').click();

  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/Nothing was saved/);
});

test('while saving it stays busy, and a blocked page cannot save', async () => {
  server(status({ app: null }), { hang: true });
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await fill(screen);
  await button(screen, 'Save GitHub App').click();
  await expect
    .element(button(screen, 'Saving…'))
    .toHaveAttribute('aria-busy', 'true');
  await screen.unmount();

  server(status({ app: null }));
  const blocked = await render(GitHubAppCard, { blocked: true });
  await enter(blocked);
  await expect.element(button(blocked, 'Save GitHub App')).toBeDisabled();
});

test('an unreadable saved app is announced and can be removed', async () => {
  server(status({ savedUnreadable: true, app: null }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/can't open it/);
  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/has no GitHub App/);
  await expect.element(button(screen, 'Remove saved app')).toBeVisible();
});

test('a read that fails says so and offers nothing to press', async () => {
  const original = window.fetch;
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 500 }),
    )) as unknown as typeof fetch;
  restore = () => {
    window.fetch = original;
  };
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/could not be read just now/))
    .toBeVisible();
  await expect.element(screen.getByRole('button')).not.toBeInTheDocument();
});

test('the confirmation takes focus, and Cancel and Escape return it', async () => {
  const methods = server(status());
  const screen = await render(GitHubAppCard, {});
  await button(screen, 'Remove saved app').click();

  const confirm = button(screen, 'Confirm removal');
  await expect.element(confirm).toHaveFocus();
  await expect
    .element(screen.getByRole('heading', { name: 'Remove demo-forge-board?' }))
    .toBeVisible();
  await expect.element(confirm).toHaveAccessibleDescription(/stays on GitHub/);

  await page.getByRole('button', { name: /^Cancel/ }).click();
  await expect.element(button(screen, 'Remove saved app')).toHaveFocus();

  await button(screen, 'Remove saved app').click();
  await userEvent.keyboard('{Escape}');
  await expect.element(button(screen, 'Remove saved app')).toHaveFocus();
  expect(methods).toEqual(['GET']);
});

test('a double click does not confirm, a later press removes and says so', async () => {
  const methods = server(status(), {
    body: change(status({ app: null })),
  });
  const screen = await render(GitHubAppCard, {});
  vi.useFakeTimers({ toFake: ['Date'] });
  await button(screen, 'Remove saved app').click();
  const confirm = button(screen, 'Confirm removal');
  await confirm.click();
  expect(methods).toEqual(['GET']);

  vi.setSystemTime(Date.now() + 500);
  await confirm.click();
  await expect.poll(() => methods).toEqual(['GET', 'DELETE']);
  await expect
    .element(screen.getByText('Removed the saved app.'))
    .toBeVisible();
  await expect
    .element(screen.getByRole('heading', { name: 'GitHub App' }))
    .toHaveFocus();
});

test('while removing it stays busy and cannot be cancelled', async () => {
  const busy: boolean[] = [];
  server(status(), { hang: true });
  const screen = await render(GitHubAppCard, {
    onbusy: (b: boolean) => busy.push(b),
  });
  vi.useFakeTimers({ toFake: ['Date'] });
  await button(screen, 'Remove saved app').click();
  vi.setSystemTime(Date.now() + 500);
  await button(screen, 'Confirm removal').click();

  const working = button(screen, 'Removing…');
  await expect.element(working).toHaveAttribute('aria-busy', 'true');
  await expect
    .element(page.getByRole('button', { name: /^Cancel/ }))
    .toBeDisabled();
  await userEvent.keyboard('{Escape}');
  await expect.element(working).toBeVisible();
  expect(busy).toEqual([true]);
});

test('a refused removal says so and the button comes back', async () => {
  server(status(), { status: 500, body: { error: 'x' } });
  const screen = await render(GitHubAppCard, {});
  vi.useFakeTimers({ toFake: ['Date'] });
  await button(screen, 'Remove saved app').click();
  vi.setSystemTime(Date.now() + 500);
  await button(screen, 'Confirm removal').click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('Could not remove the saved app. Try again.');
  await expect.element(button(screen, 'Remove saved app')).toBeEnabled();
});

test('removing the last app leaves a confirmation and the way to create another', async () => {
  server(status(), {
    body: change(status({ app: null })),
  });
  const screen = await render(GitHubAppCard, {});
  vi.useFakeTimers({ toFake: ['Date'] });
  await button(screen, 'Remove saved app').click();
  vi.setSystemTime(Date.now() + 500);
  await button(screen, 'Confirm removal').click();

  await expect
    .element(screen.getByText('Removed the saved app.'))
    .toBeVisible();
  await expect
    .element(screen.getByRole('button', { name: 'Create a GitHub App' }))
    .toBeVisible();
  await expect.element(enterButton(screen)).toBeVisible();
  await expect.element(field(screen, 'Client ID')).not.toBeInTheDocument();
});

const hookBox = (screen: Awaited<ReturnType<typeof render>>) =>
  screen.getByRole('checkbox', { name: 'Set up instant updates' });

test('the webhook box starts unticked and a plain save says no to it', async () => {
  server(status({ app: null }), { body: change(status()) });
  const screen = await render(GitHubAppCard, {});
  await enter(screen);

  await expect.element(hookBox(screen)).not.toBeChecked();
  await expect.element(hookBox(screen)).toBeEnabled();
  await expect
    .element(hookBox(screen))
    .toHaveAccessibleDescription(/nothing changes on GitHub/);
  await fill(screen);
  await button(screen, 'Save GitHub App').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ webhook: false });
});

test('ticking the webhook box sends webhook: true', async () => {
  server(status({ app: null }), { body: change(status()) });
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await hookBox(screen).click();
  await fill(screen);
  await button(screen, 'Save GitHub App').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ webhook: true });
  expect(sent[0]).not.toHaveProperty('appId');
});

test('with an address GitHub cannot reach the box is off and says why', async () => {
  server(status({ app: null, publicAddress: false }));
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await expect.element(hookBox(screen)).toBeDisabled();
  await expect.element(hookBox(screen)).not.toBeChecked();
  await expect
    .element(hookBox(screen))
    .toHaveAccessibleDescription(/GitHub can't reach/);
});

test('an app whose webhook is set says instant updates are on', async () => {
  server(status({ app: { ...app, webhook: 'set' } }));
  const screen = await render(GitHubAppCard, {});
  await expect
    .element(screen.getByText(/Instant updates are on/))
    .toBeVisible();
  await expect
    .element(button(screen, 'Try the webhook again'))
    .not.toBeInTheDocument();
});

test('an app that was never asked says nothing about a webhook', async () => {
  server(status());
  const screen = await render(GitHubAppCard, {});
  await expect
    .element(screen.getByText('demo-forge-board').first())
    .toBeVisible();
  await expect.element(screen.getByText(/webhook/i)).not.toBeInTheDocument();
  await expect
    .element(screen.getByText(/Instant updates are on/))
    .not.toBeInTheDocument();
});

test('a webhook that was not set can be retried through the form, box ticked', async () => {
  server(status({ app: { ...app, webhook: 'not_set' } }), {
    body: change(status({ app: { ...app, webhook: 'set' } })),
  });
  const screen = await render(GitHubAppCard, {});
  await expect
    .element(screen.getByText(/The webhook could not be set/))
    .toBeVisible();
  await button(screen, 'Try the webhook again').click();

  await expect.element(hookBox(screen)).toBeChecked();
  await expect.element(field(screen, 'App ID')).toHaveFocus();
  await fill(screen);
  await button(screen, 'Save GitHub App').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ appId: 42, webhook: true });
  await expect
    .element(screen.getByText(/Instant updates are on/))
    .toBeVisible();
  await expect.element(field(screen, 'App ID')).not.toBeInTheDocument();
});

test('a retried webhook that fails says why and what to check', async () => {
  server(status({ app: { ...app, webhook: 'not_set' } }), {
    body: {
      ...change(status({ app: { ...app, webhook: 'not_set' } })),
      webhookFailure: 'bad_credentials',
    },
  });
  const screen = await render(GitHubAppCard, {});
  await button(screen, 'Try the webhook again').click();
  await fill(screen);
  await button(screen, 'Save GitHub App').click();
  await expect.poll(() => sent.length).toBe(1);
  await expect
    .element(screen.getByText(/did not accept the app's private key/i))
    .toBeVisible();
  await expect.element(button(screen, 'Try the webhook again')).toBeVisible();
});

test('a saved app can have its secret or key replaced, keeping the sign-in', async () => {
  server(status(), { body: change(status()) });
  const screen = await render(GitHubAppCard, {});
  await button(screen, 'Replace secret or key').click();

  await expect.element(field(screen, 'App ID')).toHaveFocus();
  await expect
    .element(screen.getByText(/keeps the app's sign-in and installations/))
    .toBeVisible();
  await expect.element(hookBox(screen)).not.toBeChecked();
  await fill(screen);
  await button(screen, 'Save GitHub App').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ appId: 42 });
  expect(sent[0]).not.toHaveProperty('webhook');
  await expect.element(field(screen, 'App ID')).not.toBeInTheDocument();
  await expect.element(button(screen, 'Replace secret or key')).toBeVisible();
});

test('Cancel and Escape close the replace form and return focus to its button', async () => {
  server(status());
  const screen = await render(GitHubAppCard, {});
  const open = button(screen, 'Replace secret or key');
  await open.click();
  await field(screen, 'Client secret').fill('typed');
  await button(screen, 'Cancel: replace secret or key').click();
  await expect.element(field(screen, 'App ID')).not.toBeInTheDocument();
  await expect.element(open).toHaveFocus();

  await open.click();
  await expect.element(field(screen, 'Client secret')).toHaveValue('');
  await userEvent.keyboard('{Escape}');
  await expect.element(field(screen, 'App ID')).not.toBeInTheDocument();
  await expect.element(open).toHaveFocus();
});

test('a failed replace says so, keeps the form and does not change the app', async () => {
  server(status(), { status: 500, body: { error: 'boom' } });
  const screen = await render(GitHubAppCard, {});
  await button(screen, 'Replace secret or key').click();
  await fill(screen);
  await button(screen, 'Save GitHub App').click();
  await expect.element(screen.getByRole('alert')).toBeVisible();
  await expect.element(field(screen, 'App ID')).toBeVisible();
  await expect.element(screen.getByText('demo-forge-board')).toBeVisible();
});

test('a webhook not set on a private address offers no retry', async () => {
  server(status({ app: { ...app, webhook: 'not_set' }, publicAddress: false }));
  const screen = await render(GitHubAppCard, {});
  await expect
    .element(screen.getByText(/GitHub can't reach this board's address/))
    .toBeVisible();
  await expect
    .element(button(screen, 'Try the webhook again'))
    .not.toBeInTheDocument();
});

test('missing permissions are named, optional ones are kept out of the warning', async () => {
  server(
    status({
      app: {
        ...app,
        missingPermissions: [
          {
            name: 'pull_requests',
            required: 'write',
            granted: 'read',
            optional: false,
          },
          {
            name: 'workflows',
            required: 'write',
            granted: 'none',
            optional: true,
          },
        ],
      },
    }),
  );
  const screen = await render(GitHubAppCard, {});
  const warning = screen.getByRole('group', { name: /Required: 1 missing/ });
  await expect
    .element(warning.getByRole('listitem').first())
    .toMatchTextContent(/Pull requests.*Merge and close.*Needs write/);
  await expect.element(warning.getByText(/Workflows/)).not.toBeInTheDocument();
});

test('optional permissions not granted are a quiet note, not a warning', async () => {
  server(
    status({
      app: {
        ...app,
        missingPermissions: [
          {
            name: 'security_events',
            required: 'read',
            granted: 'none',
            optional: true,
          },
        ],
      },
    }),
  );
  const screen = await render(GitHubAppCard, {});
  await expect
    .element(screen.getByText('Optional: 1 not turned on'))
    .toBeVisible();
  await expect
    .element(screen.getByRole('listitem').first())
    .toMatchTextContent(/Code scanning alerts.*Needs read/);
  await expect
    .element(screen.getByRole('group', { name: /Required:/ }))
    .not.toBeInTheDocument();
});

test('writing deployments is offered as its own line, over the read', async () => {
  server(
    status({
      app: {
        ...app,
        missingPermissions: [
          {
            name: 'deployments',
            required: 'write',
            granted: 'read',
            optional: true,
          },
        ],
      },
    }),
  );
  const screen = await render(GitHubAppCard, {});
  await expect
    .element(screen.getByRole('listitem').first())
    .toMatchTextContent(
      /Deployments.*Approve waiting deployments.*Needs write/,
    );
  await expect
    .element(
      screen.getByText(
        'Under Repository permissions, set Deployments to Read and write.',
      ),
    )
    .toBeVisible();
});

const APP_PAGE =
  'https://github.com/settings/apps/demo-forge-board/permissions';
const INSTALLATION_PAGE =
  'https://github.com/organizations/acme-demo/settings/installations/2';
const deployments = {
  name: 'deployments',
  required: 'read',
  granted: 'none',
  optional: true,
};

test("the optional note links to the app's permissions page in a new tab", async () => {
  server(
    status({
      app: {
        ...app,
        permissionsUrl: APP_PAGE,
        missingPermissions: [deployments],
      },
    }),
  );
  const screen = await render(GitHubAppCard, {});
  const link = screen.getByRole('link', {
    name: 'App permissions on GitHub (opens in a new tab)',
  });

  await expect.element(link).toHaveAttribute('href', APP_PAGE);
  await expect.element(link).toHaveAttribute('target', '_blank');
  await expect.element(link).toHaveAttribute('rel', 'noopener noreferrer');
});

test('an installation with a permission to accept links to its settings page', async () => {
  server(
    status({
      app: {
        ...app,
        missingPermissions: [],
        installations: [
          {
            id: 2,
            accountLogin: 'acme-demo',
            settingsUrl: INSTALLATION_PAGE,
            missingPermissions: [deployments],
          },
        ],
      },
    }),
  );
  const screen = await render(GitHubAppCard, {});
  const link = screen.getByRole('link', {
    name: 'acme-demo installation settings on GitHub (opens in a new tab)',
  });

  await expect.element(link).toHaveAttribute('href', INSTALLATION_PAGE);
  await expect.element(link).toHaveAttribute('target', '_blank');
  await expect.element(link).toHaveAttribute('rel', 'noopener noreferrer');
});

test('permissions that were not checked, or none missing, say nothing', async () => {
  server(status({ app: { ...app, missingPermissions: [] } }));
  const screen = await render(GitHubAppCard, {});
  await expect
    .element(screen.getByText('demo-forge-board').first())
    .toBeVisible();
  await expect
    .element(screen.getByText(/Needs (read|write)/))
    .not.toBeInTheDocument();
});

const contents = {
  name: 'contents',
  required: 'read',
  granted: 'none',
  optional: false,
};

test('each installation lacking a permission is named with it', async () => {
  server(
    status({
      app: {
        ...app,
        missingPermissions: [],
        installations: [
          { id: 1, accountLogin: 'octo-demo', missingPermissions: [] },
          { id: 2, accountLogin: 'acme-demo', missingPermissions: [contents] },
          { id: 3, accountLogin: 'globex-demo', missingPermissions: null },
        ],
      },
    }),
  );
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(
      screen.getByRole('group', {
        name: /Required: 1 not accepted on acme-demo/,
      }),
    )
    .toMatchTextContent(/Contents.*Needs read/);
  await expect
    .element(screen.getByText(/globex-demo.*couldn't be checked/))
    .toBeVisible();
  await expect.element(screen.getByText(/octo-demo/)).not.toBeInTheDocument();
});

test('each installation is told apart for the optional permissions it has not accepted', async () => {
  server(
    status({
      app: {
        ...app,
        missingPermissions: [],
        installations: [
          {
            id: 2,
            accountLogin: 'acme-demo',
            missingPermissions: [
              {
                name: 'security_events',
                required: 'read',
                granted: 'none',
                optional: true,
              },
            ],
          },
        ],
      },
    }),
  );
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText('Optional: 1 not accepted on acme-demo'))
    .toBeVisible();
  await expect
    .element(screen.getByRole('listitem').first())
    .toMatchTextContent(/Code scanning alerts.*Needs read/);
  await expect
    .element(screen.getByRole('group', { name: /Required:/ }))
    .not.toBeInTheDocument();
});

test('installations with everything the board needs add nothing', async () => {
  server(
    status({
      app: {
        ...app,
        missingPermissions: [],
        installations: [
          { id: 1, accountLogin: 'octo-demo', missingPermissions: [] },
        ],
      },
    }),
  );
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText('demo-forge-board').first())
    .toBeVisible();
  await expect
    .element(screen.getByText(/octo-demo|[Ii]nstallation.*accept/))
    .not.toBeInTheDocument();
});

test('tells the page which app is in effect, on the read and after a save', async () => {
  const seen: (string | undefined)[] = [];
  server(status({ app: null }), {
    body: change(status()),
  });
  const screen = await render(GitHubAppCard, {
    onapp: (v: { app: { name: string } | null }) => seen.push(v.app?.name),
  });
  await expect.poll(() => seen).toEqual([undefined]);
  await enter(screen);
  await fill(screen);
  await button(screen, 'Save GitHub App').click();

  await expect.poll(() => seen).toEqual([undefined, 'demo-forge-board']);
});

// "Use a different app" (#5341): the way to move to another App.
const different = (screen: Awaited<ReturnType<typeof render>>) =>
  button(screen, 'Use a different app');
const confirmHeading = 'Use a different app instead of demo-forge-board?';

async function openDifferent(screen: Awaited<ReturnType<typeof render>>) {
  await different(screen).click();
  // Past the guard against a double click on the button that opened it.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + 1000);
  await button(screen, 'Continue').click();
}

async function expectNoViolations() {
  const result = await axe.run(document.body, {
    runOnly: AXE_TAGS,
  });
  expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

test('a different app is confirmed first, and Cancel and Escape return focus', async () => {
  const methods = server(status());
  const screen = await render(GitHubAppCard, {});

  await different(screen).click();
  await expect
    .element(screen.getByRole('heading', { name: confirmHeading }))
    .toBeVisible();
  await expect.element(button(screen, 'Continue')).toHaveFocus();
  await expect
    .element(button(screen, 'Continue'))
    .toHaveAccessibleDescription(/Nothing changes until/);
  await expect
    .element(screen.getByText(/forgets this app and its secrets/))
    .toBeVisible();
  await expect.element(field(screen, 'Client ID')).not.toBeInTheDocument();
  await expectNoViolations();

  await button(screen, `Cancel: ${confirmHeading}`).click();
  await expect.element(different(screen)).toHaveFocus();

  await different(screen).click();
  await userEvent.keyboard('{Escape}');
  await expect.element(different(screen)).toHaveFocus();
  expect(methods).toEqual(['GET']);
});

test('a double click on Use a different app does not continue', async () => {
  server(status());
  const screen = await render(GitHubAppCard, {});

  await different(screen).click();
  await button(screen, 'Continue').click();

  await expect.element(field(screen, 'Client ID')).not.toBeInTheDocument();
});

test('continuing offers to create or enter an app, and can keep the current one', async () => {
  await page.viewport(390, 844);
  const methods = server(status());
  const screen = await render(GitHubAppCard, {});

  await openDifferent(screen);

  await expect
    .element(screen.getByRole('heading', { name: 'A different app' }))
    .toHaveFocus();
  await expect.element(button(screen, 'Create a GitHub App')).toBeVisible();
  await expect.element(enterButton(screen)).toBeVisible();
  await expect.element(field(screen, 'Client ID')).not.toBeInTheDocument();
  await expect.element(different(screen)).not.toBeInTheDocument();
  await expectNoViolations();

  // Entering one is a turn of its own, and Cancel there comes back to creating.
  await enter(screen);
  await expect.element(field(screen, 'Client ID')).toBeVisible();
  await expect
    .element(button(screen, 'Create a GitHub App'))
    .not.toBeInTheDocument();
  await field(screen, 'Client secret').fill('typed');
  await button(screen, 'Cancel: enter an existing app').click();
  await expect.element(button(screen, 'Create a GitHub App')).toBeVisible();

  // Cancel on the create form keeps the current app.
  await button(screen, 'Cancel: use a different app').click();
  await expect.element(field(screen, 'Client ID')).not.toBeInTheDocument();
  await expect.element(different(screen)).toHaveFocus();

  await openDifferent(screen);
  await enter(screen);
  await expect.element(field(screen, 'Client secret')).toHaveValue('');
  await userEvent.keyboard('{Escape}');
  await expect.element(different(screen)).toHaveFocus();
  expect(methods).toEqual(['GET']);
});

test('saving a different app shows it in place of the form', async () => {
  server(status(), { body: change(status()) });
  const screen = await render(GitHubAppCard, {});
  await openDifferent(screen);
  await enter(screen);

  await fill(screen);
  await button(screen, 'Save GitHub App').click();

  await expect
    .element(screen.getByText('demo-forge-board').first())
    .toBeVisible();
  expect(sent[0]).toMatchObject({ clientId: 'Iv1.demo' });
  await expect.element(field(screen, 'Client ID')).not.toBeInTheDocument();
  await expect
    .element(button(screen, 'Create a GitHub App'))
    .not.toBeInTheDocument();
});

test('a board that cannot keep secrets offers no different app', async () => {
  server(status({ canSave: false }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText('demo-forge-board').first())
    .toBeVisible();
  await expect.element(different(screen)).not.toBeInTheDocument();
});

test('a failed creation with an app says where to start again', async () => {
  history.replaceState(null, '', '?error=app_creation_failed');
  server(status());
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/It is under Use a different app\./);
  history.replaceState(null, '', location.pathname);
});

// A saved app can be left for another one too (#5341, settings-05/09).
const savedHeading = 'Use a different app instead of demo-forge-board?';

test('a saved app unreadable here still offers only removing it', async () => {
  server(status({ savedUnreadable: true }));
  const screen = await render(GitHubAppCard, {});
  await expect.element(button(screen, 'Remove saved app')).toBeVisible();
  await expect.element(different(screen)).not.toBeInTheDocument();
});

test('the confirmation buttons sit inside its box', async () => {
  server(status());
  const screen = await render(GitHubAppCard, {});
  await button(screen, 'Remove saved app').click();
  const box = document.querySelector('.confirmation');
  expect(box?.contains(button(screen, 'Confirm removal').element())).toBe(true);
  expect(
    box?.contains(button(screen, 'Cancel: Remove demo-forge-board?').element()),
  ).toBe(true);
});

test('the setup guide opens in a new tab', async () => {
  server(status());
  const screen = await render(GitHubAppCard, {});
  const guide = screen.getByRole('link', { name: /Setup guide/ });
  await expect.element(guide).toHaveAttribute('target', '_blank');
  await expect.element(guide).toMatchTextContent(/opens in a new tab/);
});

const pullRequests = {
  name: 'pull_requests',
  required: 'write',
  granted: 'read',
  optional: false,
};

test('missing permissions are a warning under the name, with Check again', async () => {
  const lacking = status({
    app: { ...app, missingPermissions: [pullRequests] },
  });
  const fine = status({ app: { ...app, missingPermissions: [] } });
  let reads = 0;
  const original = window.fetch;
  server(lacking);
  const inner = window.fetch;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? 'GET') === 'GET' && ++reads > 1)
      return Promise.resolve(new Response(JSON.stringify(fine)));
    return inner(input, init);
  }) as typeof fetch;
  restore = () => {
    window.fetch = original;
  };
  const screen = await render(GitHubAppCard, {});

  const warning = screen.getByRole('group', { name: /Required: \d+ missing/ });
  await expect.element(warning).toBeVisible();
  await expect
    .element(warning)
    .toMatchTextContent(/Pull requests.*Needs write/);
  await expect
    .element(warning.getByRole('link', { name: /Open the app on GitHub/ }))
    .toHaveAttribute('target', '_blank');
  await expectNoViolations();

  await button(screen, 'Check again').click();
  await expect
    .element(screen.getByText(/Checked again. The app has every permission/))
    .toBeInTheDocument();
  await expect.element(warning).not.toBeInTheDocument();
  await expect.element(button(screen, 'Check again')).not.toBeInTheDocument();
});

test('a failed check again says so and keeps the warning', async () => {
  server(status({ app: { ...app, missingPermissions: [pullRequests] } }));
  const screen = await render(GitHubAppCard, {});
  await expect.element(button(screen, 'Check again')).toBeVisible();
  const original = window.fetch;
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 500 }),
    )) as unknown as typeof fetch;
  restore = () => {
    window.fetch = original;
  };
  await button(screen, 'Check again').click();
  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/could not be checked just now/);
  await expect.element(button(screen, 'Check again')).toBeVisible();
  await expect
    .element(screen.getByRole('group', { name: /Required: \d+ missing/ }))
    .toBeVisible();
});

test('the webhook warning holds its own action and does not retry itself', async () => {
  const methods = server(status({ app: { ...app, webhook: 'not_set' } }));
  const screen = await render(GitHubAppCard, {});
  const warning = screen.getByRole('group', { name: /Webhook not set/ });
  await expect.element(warning).toBeVisible();
  await expect
    .element(warning.getByRole('button', { name: 'Try the webhook again' }))
    .toBeVisible();
  expect(methods).toEqual(['GET']);
});

// Entering an app by hand (#5342): what to set on GitHub, with the board's
// own addresses to copy, and a private key that can come from the .pem file.
const URLS = {
  homepage: 'https://board.example.com',
  callback: 'https://board.example.com/api/v1/connections/github/callback',
  setup: 'https://board.example.com/api/v1/connections/github/installed',
};
const manual = (over = {}) => status({ app: null, urls: URLS, ...over });
const COPIES = [
  ['Copy homepage URL', URLS.homepage],
  ['Copy callback URL', URLS.callback],
  ['Copy setup URL', URLS.setup],
] as const;

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
}
afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.restoreAllMocks();
});
const statuses = (screen: Awaited<ReturnType<typeof render>>) =>
  [...screen.container.querySelectorAll('[role="status"]')] as HTMLElement[];

test('the by-hand form lists every setting to make on GitHub', async () => {
  server(manual());
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  for (const text of [
    /Expire user authorization tokens/,
    /Request user authorization\s+\(OAuth\) during installation/,
    /Enable Device Flow/,
    /Redirect on update/,
    /SSL verification/,
    /Only on this account/,
    /organization you belong to/,
  ]) {
    await expect.element(screen.getByText(text).first()).toBeVisible();
  }
  for (const name of ['Contents', 'Pull requests', 'Metadata']) {
    await expect.element(screen.getByText(name, { exact: true })).toBeVisible();
  }
  for (const url of Object.values(URLS)) {
    await expect.element(screen.getByText(url, { exact: true })).toBeVisible();
  }
});

test('each address has its own copy button, and Copied is announced once written', async () => {
  const written: string[] = [];
  stubClipboard(async (t) => {
    written.push(t);
  });
  server(manual());
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await expect.element(field(screen, 'Client ID')).toBeVisible();
  expect(statuses(screen).map((s) => s.textContent?.trim())).toEqual([
    '',
    '',
    '',
  ]);
  for (const [i, [name, url]] of COPIES.entries()) {
    await button(screen, name).click();
    await expect
      .poll(() => statuses(screen)[i]?.textContent?.trim())
      .toBe('Copied');
    expect(written.at(-1)).toBe(url);
  }
});

test('a refused clipboard falls back to the selection copy', async () => {
  stubClipboard(() => Promise.reject(new Error('denied')));
  const exec = vi.spyOn(document, 'execCommand').mockReturnValue(true);
  server(manual());
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await button(screen, 'Copy callback URL').click();
  await expect
    .poll(() => statuses(screen)[1]?.textContent?.trim())
    .toBe('Copied');
  expect(exec).toHaveBeenCalledWith('copy');
});

test('when nothing can copy, it says so and the address stays to select', async () => {
  stubClipboard(() => Promise.reject(new Error('denied')));
  vi.spyOn(document, 'execCommand').mockReturnValue(false);
  server(manual());
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await button(screen, 'Copy homepage URL').click();
  await expect
    .poll(() => statuses(screen)[0]?.textContent)
    .toMatch(/Couldn't copy\. Select the address/);
  await expect
    .element(screen.getByText(URLS.homepage, { exact: true }))
    .toBeVisible();
});

test('a status that gave no addresses shows no copy buttons', async () => {
  server(status({ app: null }));
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await expect.element(field(screen, 'Client ID')).toBeVisible();
  await expect
    .element(button(screen, 'Copy homepage URL'))
    .not.toBeInTheDocument();
});

test('replacing a secret does not repeat the setup steps', async () => {
  server(status({ urls: URLS }));
  const screen = await render(GitHubAppCard, {});
  await button(screen, 'Replace secret or key').click();
  await expect.element(field(screen, 'App ID')).toBeVisible();
  await expect
    .element(button(screen, 'Copy homepage URL'))
    .not.toBeInTheDocument();
});

const pemInput = (screen: Awaited<ReturnType<typeof render>>) =>
  screen.container.querySelector('input[type="file"]') as HTMLInputElement;
const pemFile = (body: string, name = 'demo-app.private-key.pem') =>
  new File([body], name, { type: '' });

test('Choose .pem file fills the private key from the file, masked', async () => {
  server(manual());
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await expect.element(button(screen, 'Choose .pem file')).toBeVisible();
  await userEvent.upload(pemInput(screen), pemFile(PEM));
  await expect.element(field(screen, 'Private key')).toHaveValue(PEM);
  await expect.element(field(screen, 'Private key')).toHaveClass('masked');
  await expect
    .element(screen.getByText(/Key read from demo-app/))
    .toBeVisible();
  // Nothing in the page says the key's text outside the field.
  expect(screen.container.textContent).not.toContain('DEMO-NOT-A-KEY');
  expect(pemInput(screen).value).toBe('');
});

test('a key from a file saves like a pasted one', async () => {
  server(manual(), { body: change(status()) });
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await fill(screen, { 'Private key': '' });
  await userEvent.upload(pemInput(screen), pemFile(PEM));
  await button(screen, 'Save GitHub App').click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ privateKey: PEM });
});

test('a file that is not a key is refused beside the field, keeping what was typed', async () => {
  server(manual());
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await field(screen, 'Private key').fill('typed key text');
  await field(screen, 'Client ID').fill('42');
  await userEvent.upload(
    pemInput(screen),
    pemFile('hunter2 not a key', 'notes.pem'),
  );
  const key = field(screen, 'Private key');
  await expect.element(key).toHaveAttribute('aria-invalid', 'true');
  await expect
    .element(key)
    .toHaveAccessibleDescription(/does not hold a private key/);
  await expect.element(key).toHaveFocus();
  await expect.element(key).toHaveValue('typed key text');
  await expect.element(field(screen, 'Client ID')).toHaveValue('42');
  expect(screen.container.textContent).not.toContain('hunter2');
});

test('a file over the size limit or of another kind is refused unread', async () => {
  server(manual());
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await expect.element(field(screen, 'Client ID')).toBeVisible();
  await userEvent.upload(pemInput(screen), pemFile('x'.repeat(20000)));
  await expect
    .element(field(screen, 'Private key'))
    .toHaveAccessibleDescription(/too large/);
  await userEvent.upload(
    pemInput(screen),
    new File(['x'], 'photo.png', { type: 'image/png' }),
  );
  await expect
    .element(field(screen, 'Private key'))
    .toHaveAccessibleDescription(/not a \.pem file/);
  await expect.element(field(screen, 'Private key')).toHaveValue('');
});

test('Enter on the file button does not save the app', async () => {
  const methods = server(manual());
  const screen = await render(GitHubAppCard, {});
  await enter(screen);
  await fill(screen);
  button(screen, 'Choose .pem file').element().focus();
  await userEvent.keyboard('{Enter}');
  expect(methods).toEqual(['GET']);
});

test('Cancel forgets a key that came from a file', async () => {
  server(status({ urls: URLS }));
  const screen = await render(GitHubAppCard, {});
  const open = button(screen, 'Replace secret or key');
  await open.click();
  await userEvent.upload(pemInput(screen), pemFile(PEM));
  await expect.element(field(screen, 'Private key')).toHaveValue(PEM);
  await button(screen, 'Cancel: replace secret or key').click();
  await open.click();
  await expect.element(field(screen, 'Private key')).toHaveValue('');
});

for (const width of [320, 390, 768, 1280]) {
  test(`the permission rows fit ${width}px and pass axe`, async () => {
    await page.viewport(width, 900);
    const wanted = (name: string, optional: boolean) => ({
      name,
      required: 'write',
      granted: 'none',
      optional,
    });
    const lacking = [
      wanted('actions', false),
      wanted('repository_advisories', true),
    ];
    server(
      status({
        app: {
          ...app,
          missingPermissions: [wanted('issues', false)],
          installations: [
            {
              id: 2,
              accountLogin: 'an-organization-with-a-very-long-demo-name',
              settingsUrl: INSTALLATION_PAGE,
              missingPermissions: lacking,
            },
          ],
        },
      }),
    );
    const screen = await render(GitHubAppCard, {});
    await expect
      .element(screen.getByText('Repository security advisories'))
      .toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    // Inside a warning the rows line up with its title, with no list indent.
    const left = (element: Element) => element.getBoundingClientRect().left;
    const title = screen.getByText('Required: 1 missing').element();
    const row = screen.getByText('Issues', { exact: true }).element();
    expect(left(row)).toBe(left(title));
    await expectNoViolations();
  });
}

const stepTexts = (screen: Awaited<ReturnType<typeof render>>) =>
  Array.from(
    screen.getByRole('list', { name: 'Steps to turn these on' }).element()
      .children,
    // A link's formatting leaves a space before its full stop, which the
    // browser drops.
    (li) => li.textContent?.replace(/\s+/g, ' ').replace(/ \./g, '.').trim(),
  );

const installation = (id: number, accountLogin: string) => ({
  id,
  accountLogin,
  settingsUrl: `https://github.com/settings/installations/${id}`,
  missingPermissions: [],
});
const lacking = (name: string, optional = true) => ({
  name,
  required: 'read',
  granted: 'none',
  optional,
});
const shownWith = (missingPermissions: unknown[], over = {}) => {
  server(
    status({
      app: {
        ...app,
        permissionsUrl: APP_PAGE,
        missingPermissions,
        installations: [
          installation(1, 'octo-demo'),
          installation(2, 'acme-demo'),
        ],
        ...over,
      },
    }),
  );
  return render(GitHubAppCard, {});
};

test('numbered steps name the section and level, then each installation (#8911)', async () => {
  await page.viewport(390, 844);
  const screen = await shownWith([
    lacking('security_events'),
    lacking('members'),
  ]);

  await expect
    .element(screen.getByRole('list', { name: 'Steps to turn these on' }))
    .toBeVisible();
  expect(stepTexts(screen)).toEqual([
    "Open the app's permissions page: App permissions on GitHub (opens in a new tab)",
    'Under Repository permissions, set Code scanning alerts to Read-only.',
    'Under Organization permissions, set Members to Read-only.',
    'Save changes.',
    'Accept the new permissions on each installation: octo-demo (opens in a new tab)acme-demo (opens in a new tab)',
  ]);
  const link = screen.getByRole('link', {
    name: 'acme-demo (opens in a new tab)',
  });
  await expect
    .element(link)
    .toHaveAttribute('href', 'https://github.com/settings/installations/2');
  await expect.element(link).toHaveAttribute('target', '_blank');
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390);
  await expectNoViolations();
});

test('only the account permission ends in linking GitHub again (#8911)', async () => {
  await page.viewport(390, 844);
  const screen = await shownWith([lacking('plan')]);

  await expect
    .element(screen.getByRole('list', { name: 'Steps to turn these on' }))
    .toBeVisible();
  expect(stepTexts(screen)).toEqual([
    "Open the app's permissions page: App permissions on GitHub (opens in a new tab)",
    'Under Account permissions, set Plan to Read-only.',
    'Save changes.',
    'Link GitHub again under Account. If it is already linked, disconnect it there first, link it, then turn sign in with GitHub back on. If Disconnect is locked, add or use a passkey first.',
  ]);
  await expect
    .element(screen.getByRole('link', { name: 'Account', exact: true }))
    .toHaveAttribute('href', '/account.html#linked-accounts');
  await expectNoViolations();
});

test('a required permission gets the same steps, with no page or installation known (#8911)', async () => {
  const screen = await shownWith([lacking('checks', false)], {
    permissionsUrl: '',
    installations: [],
  });

  await expect
    .element(screen.getByRole('list', { name: 'Steps to turn these on' }))
    .toBeVisible();
  expect(stepTexts(screen)).toEqual([
    "Open the app's settings on GitHub, then Permissions & events.",
    'Under Repository permissions, set Checks to Read-only.',
    'Save changes.',
    'Accept the new permissions where the app is installed.',
  ]);
});

// A reload between deleting the app on GitHub and telling the board.
function missingApp(check: { status: number; body: unknown }) {
  const calls: string[] = [];
  const base = {
    oldAppGone: false,
    oldAppMissing: true,
    owner: 'octo-demo',
    ownerType: 'User',
    deleteUrl: 'https://github.com/settings/apps/demo-forge-board/advanced',
    appsUrl: 'https://github.com/settings/apps',
  };
  let replacement: typeof base = base;
  const original = window.fetch;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = requestUrl(input).pathname;
    if (!path.startsWith('/api/v1/connections/github/app'))
      return original(input, init);
    calls.push(`${init?.method ?? 'GET'} ${path.split('/github/')[1]}`);
    if (path.endsWith('/check')) {
      // GitHub has the app after all.
      if (check.status === 409) replacement = { ...base, oldAppMissing: false };
      return Promise.resolve(
        new Response(JSON.stringify(check.body), { status: check.status }),
      );
    }
    return Promise.resolve(
      new Response(JSON.stringify(status({ replacement })), { status: 200 }),
    );
  }) as unknown as typeof fetch;
  restore = () => {
    window.fetch = original;
  };
  return calls;
}

test('an app already missing from GitHub is not said to be there, and finishing checks first', async () => {
  const calls = missingApp({
    status: 200,
    body: change(
      status({
        replacement: {
          oldAppGone: true,
          oldAppMissing: false,
          owner: 'octo-demo',
          ownerType: 'User',
          deleteUrl: '',
          appsUrl: '',
        },
      }),
    ),
  });
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/demo-forge-board is gone from GitHub/))
    .toBeVisible();
  await expect
    .element(screen.getByText(/is still on GitHub/))
    .not.toBeInTheDocument();
  await expect.element(button(screen, 'Remove saved app')).toBeVisible();
  await expect
    .element(button(screen, 'Cancel replacement'))
    .not.toBeInTheDocument();
  await button(screen, 'Finish replacing').click();

  await expect
    .element(screen.getByRole('heading', { name: /Step 2 of 2/ }))
    .toBeVisible();
  expect(calls).toContain('POST app/replacement/check');
  await expectNoViolations();
});

for (const [why, check, says] of [
  [
    'GitHub still has it',
    { status: 409, body: { error: 'x', code: 'old_app_exists' } },
    'GitHub still has demo-forge-board, so nothing has changed.',
  ],
  [
    'GitHub cannot be asked',
    { status: 502, body: { error: 'x', code: 'github_unreachable' } },
    "Couldn't check with GitHub, so nothing has changed.",
  ],
  [
    'GitHub sign-in is the only way in',
    { status: 409, body: { error: 'x', code: 'last_way_in' } },
    'GitHub sign-in is your only way in. Add a passkey or allow another account first.',
  ],
] as const) {
  test(`finishing says why it stopped when ${why}`, async () => {
    missingApp(check);
    const screen = await render(GitHubAppCard, {});

    await button(screen, 'Finish replacing').click();

    await expect.element(screen.getByRole('alert')).toHaveTextContent(says);
    await expect
      .element(screen.getByRole('heading', { name: /Step 2 of 2/ }))
      .not.toBeInTheDocument();
  });
}

test('the app section holds a placeholder while it is read', async () => {
  const original = window.fetch;
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
  restore = () => {
    window.fetch = original;
  };
  const { container } = await render(GitHubAppCard);
  expect(
    container.querySelector('[aria-busy="true"] [data-testid="list-skeleton"]'),
  ).toBeTruthy();
  await expect
    .element(page.getByText('Loading the GitHub App…'))
    .toBeInTheDocument();
});
