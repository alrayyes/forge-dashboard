import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { GitHubAppCard } from './index.js';

// Creating the app from Settings (#5342): the form, what pressing Create
// sends, and what each way back from GitHub says. The wording is
// create-app.test.ts; the page around it is tests/settings-github-app-create.

const MANIFEST_URL = '/api/v1/connections/github/app/manifest';
const started = {
  postUrl: 'https://github.com/settings/apps/new?state=abc',
  manifest: { name: 'forge-board-1', public: false },
  expiresAt: '2026-12-05T13:45:00Z',
};

const none = (over = {}) => ({
  app: null,
  canSave: true,
  savedUnreadable: false,
  publicAddress: true,
  urls: { homepage: '', callback: '', setup: '' },
  ...over,
});

const server = {
  source: 'server',
  active: true,
  appId: 7,
  clientId: 'Iv1.demo',
  slug: 'demo-server-app',
  name: 'demo-server-app',
  owner: 'octo-demo',
  settingsUrl: 'https://github.com/apps/demo-server-app',
  fallback: null,
  missingPermissions: null,
  webhook: 'unmanaged',
};

let restore = () => {};
const posts: unknown[] = [];
const submitted: Array<{ action: string; method: string; fields: string[][] }> =
  [];

// GET answers the status; POST to the manifest route answers `manifest`.
function answer(
  status: unknown,
  manifest: { status?: number; body?: unknown; hang?: boolean } = {},
) {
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
    if (url.pathname === MANIFEST_URL) {
      posts.push(JSON.parse(String(init?.body)));
      if (manifest.hang) return new Promise<Response>(() => {});
      return Promise.resolve(
        new Response(JSON.stringify(manifest.body ?? started), {
          status: manifest.status ?? 200,
        }),
      );
    }
    if (url.pathname === '/api/v1/connections/github/app') {
      return Promise.resolve(new Response(JSON.stringify(status)));
    }
    return original(input, init);
  }) as unknown as typeof fetch;
  restore = () => {
    window.fetch = original;
  };
}

const realSubmit = HTMLFormElement.prototype.submit;
beforeEach(() => {
  posts.length = 0;
  submitted.length = 0;
  // Leaving for GitHub would end the test, so the form is recorded instead.
  HTMLFormElement.prototype.submit = function (this: HTMLFormElement) {
    submitted.push({
      action: this.action,
      method: this.method,
      fields: [...new FormData(this).entries()].map(([k, v]) => [k, String(v)]),
    });
  };
});
afterEach(() => {
  restore();
  HTMLFormElement.prototype.submit = realSubmit;
  history.replaceState(null, '', location.pathname);
});

const create = (screen: Awaited<ReturnType<typeof render>>) =>
  screen.getByRole('button', { name: 'Create a GitHub App', exact: true });

test('with no app the choices are offered, and the page says what happens', async () => {
  answer(none());
  const screen = await render(GitHubAppCard, {});

  await expect.element(create(screen)).toBeVisible();
  await expect
    .element(screen.getByRole('radio', { name: 'My account' }))
    .toBeChecked();
  await expect
    .element(screen.getByRole('checkbox', { name: /Instant updates/ }))
    .toBeChecked();
  await expect.element(screen.getByText(/Read only: checks/)).toBeVisible();
  await expect
    .element(screen.getByText(/only the account or organization that owns it/))
    .toBeVisible();
});

test('a private address locks instant updates off and says why', async () => {
  answer(none({ publicAddress: false }));
  const screen = await render(GitHubAppCard, {});

  const box = screen.getByRole('checkbox', { name: /Instant updates/ });
  await expect.element(box).toBeDisabled();
  await expect.element(box).not.toBeChecked();
  await expect.element(box).toHaveAccessibleDescription(/can't reach/);
});

test('an organization must be named, and the error sits by the button', async () => {
  answer(none());
  const screen = await render(GitHubAppCard, {});
  await screen.getByRole('radio', { name: 'An organization' }).click();
  await create(screen).click();

  const field = screen.getByRole('textbox', { name: 'Organization name' });
  await expect.element(field).toHaveAttribute('aria-invalid', 'true');
  await expect
    .element(field)
    .toHaveAccessibleDescription(/Enter the organization/);
  await expect.element(screen.getByRole('alert')).toBeVisible();
  await expect.element(screen.getByRole('alert')).toHaveFocus();
  expect(posts).toEqual([]);

  await field.fill('octo-demo');
  await expect.element(field).toHaveValue('octo-demo');
});

test('Create posts the choices, then leaves for GitHub with the manifest in one field', async () => {
  answer(none());
  const screen = await render(GitHubAppCard, {});
  await screen.getByRole('radio', { name: 'An organization' }).click();
  await screen
    .getByRole('textbox', { name: 'Organization name' })
    .fill('octo-demo');
  await create(screen).click();

  await vi.waitFor(() => expect(submitted).toHaveLength(1));
  expect(posts).toEqual([
    { owner: 'octo-demo', webhook: true, returnTo: 'settings' },
  ]);
  expect(submitted[0]).toEqual({
    action: started.postUrl,
    method: 'post',
    fields: [['manifest', JSON.stringify(started.manifest)]],
  });
  await expect
    .element(screen.getByText(/Press Create GitHub App there within one hour/))
    .toBeVisible();
  await expect
    .element(screen.getByRole('button', { name: 'Opening GitHub…' }))
    .toHaveAttribute('aria-busy', 'true');
});

test('Enter in the organization field creates the app and never submits the page', async () => {
  answer(none());
  const onsubmit = vi.fn((e: Event) => e.preventDefault());
  const screen = await render(GitHubAppCard, {});
  document.addEventListener('submit', onsubmit);
  await screen.getByRole('radio', { name: 'An organization' }).click();
  const field = screen.getByRole('textbox', { name: 'Organization name' });
  await field.fill('octo-demo');
  await field.element().dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    }),
  );

  // Wait for the leaving too: after the test, submit() is the real one again.
  await vi.waitFor(() => expect(submitted).toHaveLength(1));
  expect(posts).toHaveLength(1);
  document.removeEventListener('submit', onsubmit);
  expect(onsubmit).not.toHaveBeenCalled();
});

test('while the request runs the button says so and a second press does nothing', async () => {
  answer(none(), { hang: true });
  const screen = await render(GitHubAppCard, {});
  await create(screen).click();

  const busy = screen.getByRole('button', { name: 'Opening GitHub…' });
  await expect.element(busy).toBeDisabled();
  expect(posts).toHaveLength(1);
});

test('two presses before the page has redrawn make one request', async () => {
  answer(none(), { hang: true });
  const screen = await render(GitHubAppCard, {});
  await expect.element(create(screen)).toBeVisible();
  const button = create(screen).element() as HTMLButtonElement;
  // Both land before Svelte has disabled the button.
  button.click();
  button.click();

  await vi.waitFor(() => expect(posts).toHaveLength(1));
  await new Promise((r) => setTimeout(r, 50));
  expect(posts).toHaveLength(1);
});

const enter = () =>
  new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  });

test('Enter on a radio or the instant updates box creates the app and does not save the page', async () => {
  answer(none());
  const screen = await render(GitHubAppCard, {});
  const radio = screen.getByRole('radio', { name: 'My account' });
  await expect.element(radio).toBeVisible();

  const onradio = enter();
  radio.element().dispatchEvent(onradio);
  expect(onradio.defaultPrevented).toBe(true);
  await vi.waitFor(() => expect(submitted).toHaveLength(1));
  expect(posts).toHaveLength(1);

  const box = screen.getByRole('checkbox', { name: /Instant updates/ });
  const onbox = enter();
  box.element().dispatchEvent(onbox);
  expect(onbox.defaultPrevented).toBe(true);
});

test('Enter that is choosing a character in an input method does nothing', async () => {
  answer(none());
  const screen = await render(GitHubAppCard, {});
  const radio = screen.getByRole('radio', { name: 'My account' });
  await expect.element(radio).toBeVisible();
  const composing = new KeyboardEvent('keydown', {
    key: 'Enter',
    isComposing: true,
    bubbles: true,
    cancelable: true,
  });
  radio.element().dispatchEvent(composing);
  await new Promise((r) => setTimeout(r, 50));
  expect(posts).toEqual([]);
});

test('Enter on a radio asks for the organization when it is not named yet', async () => {
  answer(none());
  const screen = await render(GitHubAppCard, {});
  await screen.getByRole('radio', { name: 'An organization' }).click();
  const radio = screen.getByRole('radio', { name: 'An organization' });
  radio.element().dispatchEvent(enter());

  await expect.element(screen.getByRole('alert')).toBeVisible();
  expect(posts).toEqual([]);
});

test('a server that cannot create says what it lacks, and nothing was changed', async () => {
  answer(none(), { status: 409, body: { error: 'x' } });
  const screen = await render(GitHubAppCard, {});
  await create(screen).click();

  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/no encryption key/);
  expect(screen.getByRole('alert').element().textContent).not.toMatch(
    /public address/,
  );
  await expect.element(screen.getByRole('alert')).toHaveFocus();
  await expect.element(create(screen)).toBeEnabled();
  expect(submitted).toEqual([]);
});

test('an owner GitHub would not accept is marked, and the error takes focus', async () => {
  answer(none(), { status: 400, body: { error: 'x' } });
  const screen = await render(GitHubAppCard, {});
  await screen.getByRole('radio', { name: 'An organization' }).click();
  const field = screen.getByRole('textbox', { name: 'Organization name' });
  await field.fill('octo-demo');
  await create(screen).click();

  const alert = screen.getByRole('alert');
  await expect.element(alert).toMatchTextContent(/would not accept that owner/);
  await expect.element(alert).toHaveFocus();
  await expect.element(field).toHaveAttribute('aria-invalid', 'true');
  await expect.element(field).toHaveAccessibleDescription(/would not accept/);
});

test('a server that cannot keep secrets offers no button', async () => {
  answer(none({ canSave: false }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/can't keep an app's secrets/))
    .toBeVisible();
  await expect.element(create(screen)).not.toBeInTheDocument();
});

test('a return from a failed creation says what happened and what to do', async () => {
  history.replaceState(null, '', '?error=app_save_failed&forge=github');
  answer(none());
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/Delete the app on GitHub/);
  await expect.element(create(screen)).toBeVisible();
});

test('a failed return is still said when the status cannot be read', async () => {
  history.replaceState(null, '', '?error=app_save_failed&forge=github');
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
    .element(screen.getByRole('alert'))
    .toMatchTextContent(/Delete the app on GitHub/);
  await expect
    .element(screen.getByText(/could not be read just now/))
    .toBeVisible();
});

test('apply_failed says the app is saved and to check, never to start again', async () => {
  history.replaceState(null, '', '?error=apply_failed&forge=github');
  answer(none({ app: server }));
  const screen = await render(GitHubAppCard, {});

  const alert = screen.getByRole('alert');
  await expect.element(alert).toMatchTextContent(/created and saved/);
  await expect.element(alert).not.toMatchTextContent(/start again/i);
});

test("the sign-in's code is left to the sign-in when no app is saved", async () => {
  history.replaceState(null, '', '?error=save_failed&forge=github');
  answer(none());
  const screen = await render(GitHubAppCard, {});

  await expect.element(create(screen)).toBeVisible();
  await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
});

test("the sign-in's code is left to the sign-in beside a saved app", async () => {
  history.replaceState(null, '', '?error=invalid_state&forge=github');
  answer(none({ app: server }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText('demo-server-app').first())
    .toBeVisible();
  await expect.element(screen.getByRole('alert')).not.toBeInTheDocument();
});

test('a created app that could not revoke the old grant says so', async () => {
  history.replaceState(null, '', '?revoke=not_confirmed');
  answer(none({ app: server }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/did not confirm it revoked.*GitHub settings/))
    .toBeVisible();
  await expect.element(screen.getByRole('alert')).toBeVisible();
});

test('it still says so when the board shows no app', async () => {
  history.replaceState(null, '', '?revoke=not_confirmed');
  answer(none());
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/did not confirm it revoked/))
    .toBeVisible();
  await expect.element(screen.getByRole('alert')).toBeVisible();
});

test('a created app whose webhook could not be set says so', async () => {
  history.replaceState(null, '', '?webhook=not_set&forge=github');
  answer(none({ app: server }));
  const screen = await render(GitHubAppCard, {});

  await expect
    .element(screen.getByText(/instant updates are off/i))
    .toBeVisible();
});
