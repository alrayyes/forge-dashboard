import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { GitHubAppCard } from './index.js';

// The GitHub App section of the Connections card: what it says about the app
// and what pressing Remove sends. What the answers mean is github-app.test.ts.

const app = {
  source: 'saved',
  active: true,
  appId: 42,
  clientId: 'Iv1.demo',
  slug: 'demo-forge-board',
  name: 'demo-forge-board',
  owner: 'octo-demo',
  settingsUrl: 'https://github.com/apps/demo-forge-board',
  fallback: { source: 'server', appId: 7, name: 'demo-server-app' },
  missingPermissions: null,
  webhook: 'unmanaged',
};

const serverApp = {
  ...app,
  source: 'server',
  appId: 7,
  slug: 'demo-server-app',
  name: 'demo-server-app',
  settingsUrl: 'https://github.com/apps/demo-server-app',
  fallback: null,
};

const status = (over = {}) => ({
  app,
  canSave: true,
  savedUnreadable: false,
  publicAddress: true,
  urls: { homepage: '', callback: '', setup: '' },
  ...over,
});

let restore = () => {};
afterEach(() => {
  restore();
  vi.useRealTimers();
});

// GET answers `read`; DELETE answers `del` (a change around the status).
function server(
  read: unknown,
  del?: { status?: number; body?: unknown; hang?: boolean },
) {
  const methods: string[] = [];
  const original = window.fetch;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url,
      location.href,
    );
    if (url.pathname !== '/api/v1/connections/github/app')
      return original(input, init);
    const method = init?.method ?? 'GET';
    methods.push(method);
    if (method === 'DELETE') {
      if (del?.hang) return new Promise<Response>(() => {});
      return Promise.resolve(
        new Response(JSON.stringify(del?.body ?? {}), {
          status: del?.status ?? 200,
        }),
      );
    }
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

test('a saved app is named, says where it came from and links to GitHub', async () => {
  server(status());
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText('demo-forge-board').first())
    .toBeVisible();
  await expect.element(screen.getByText('Saved here')).toBeVisible();
  const link = screen.getByRole('link', { name: /App settings on GitHub/ });
  await expect
    .element(link)
    .toHaveAttribute('href', 'https://github.com/apps/demo-forge-board');
  await expect.element(link).toHaveAttribute('target', '_blank');
  await expect.element(link).toMatchTextContent(/opens in a new tab/);
  await expect
    .element(screen.getByText(/Default: demo-server-app/))
    .toBeVisible();
  await expect.element(button(screen, 'Reset to default')).toBeVisible();
  await expect
    .element(screen.getByText(/saves the token fields below/))
    .toBeVisible();
});

test('the server app is named and offers nothing to remove', async () => {
  server(status({ app: serverApp }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText("From the server's configuration"))
    .toBeVisible();
  await expect.element(screen.getByRole('button')).not.toBeInTheDocument();
});

test('with no app nothing is drawn', async () => {
  const methods = server(status({ app: null }));
  const screen = await render(GitHubAppCard, {});

  await expect.poll(() => methods).toEqual(['GET']);
  await expect.element(screen.getByRole('heading')).not.toBeInTheDocument();
  await expect.element(screen.getByRole('button')).not.toBeInTheDocument();
});

test('a saved app that waits for a restart says so', async () => {
  server(status({ app: { ...app, active: false } }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/starts using this app when it restarts/))
    .toBeVisible();
});

test('an unreadable saved app is announced and can be removed', async () => {
  server(status({ savedUnreadable: true, app: serverApp }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/can't open it/);
  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/uses demo-server-app/);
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
  await button(screen, 'Reset to default').click();

  const confirm = button(screen, 'Confirm reset');
  await expect.element(confirm).toHaveFocus();
  await expect
    .element(screen.getByRole('heading', { name: 'Reset to demo-server-app?' }))
    .toBeVisible();
  await expect.element(confirm).toHaveAccessibleDescription(/stays on GitHub/);

  await page.getByRole('button', { name: /^Cancel/ }).click();
  await expect.element(button(screen, 'Reset to default')).toHaveFocus();

  await button(screen, 'Reset to default').click();
  await userEvent.keyboard('{Escape}');
  await expect.element(button(screen, 'Reset to default')).toHaveFocus();
  expect(methods).toEqual(['GET']);
});

test('a double click does not confirm, a later press removes and says so', async () => {
  const methods = server(status(), {
    body: change(status({ app: serverApp })),
  });
  const screen = await render(GitHubAppCard, {});
  vi.useFakeTimers({ toFake: ['Date'] });
  await button(screen, 'Reset to default').click();
  const confirm = button(screen, 'Confirm reset');
  await confirm.click();
  expect(methods).toEqual(['GET']);

  vi.setSystemTime(Date.now() + 500);
  await confirm.click();
  await expect.poll(() => methods).toEqual(['GET', 'DELETE']);
  await expect
    .element(screen.getByText("Reset to the server's app."))
    .toBeVisible();
  await expect
    .element(screen.getByText("From the server's configuration"))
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
  await button(screen, 'Reset to default').click();
  vi.setSystemTime(Date.now() + 500);
  await button(screen, 'Confirm reset').click();

  const working = button(screen, 'Resetting…');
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
  await button(screen, 'Reset to default').click();
  vi.setSystemTime(Date.now() + 500);
  await button(screen, 'Confirm reset').click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('Could not remove the saved app. Try again.');
  await expect.element(button(screen, 'Reset to default')).toBeEnabled();
});

test('removing the last app leaves a confirmation and nothing else', async () => {
  server(status({ app: { ...app, fallback: null } }), {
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
  await expect.element(screen.getByRole('button')).not.toBeInTheDocument();
});
