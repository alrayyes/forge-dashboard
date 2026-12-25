import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Account from '../routes/(app)/account/+page.svelte';
import { PASSKEY_REQUIRED, session } from './session-state.svelte.js';

// The Account page: who is signed in and the ways back in (#8449).

const realFetch = window.fetch;

const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

const NOTHING = {
  githubAppConfigured: false,
  githubAppInstalled: false,
  githubOAuthConfigured: false,
  githubOAuthConnected: false,
  githubOAuthNeedsSignIn: false,
  githubSignInEnabled: false,
  githubLogin: '',
  forgejoUrl: '',
  forgejoOAuthConnected: false,
  forgejoOAuthNeedsSignIn: false,
  forgejoSignInEnabled: false,
  forgejoLogin: '',
};

const GITHUB = {
  ...NOTHING,
  githubAppConfigured: true,
  githubAppInstalled: true,
  githubOAuthConfigured: true,
  githubOAuthConnected: true,
  githubLogin: 'demo-owner',
};

const KEY = { id: 'k1', label: 'Laptop', createdAt: '2026-01-01T00:00:00Z' };

async function open({
  settings = NOTHING as Record<string, unknown>,
  passkeys = [KEY] as unknown[],
  kind = 'passkey' as 'passkey' | 'forge',
  search = '',
} = {}) {
  const sent: { method: string; path: string; body?: string }[] = [];
  session.kind = kind;
  session.signedInWith = kind === 'forge' ? 'GitHub' : '';
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    sent.push({
      method: init?.method ?? 'GET',
      path,
      body: init?.body as string | undefined,
    });
    if (path === '/api/v1/settings') return json(settings);
    if (path === '/api/v1/auth/session')
      return json({
        username: 'demo-owner',
        displayName: 'Demo Owner',
        kind,
        ...(kind === 'forge' ? { signedInWith: 'GitHub' } : {}),
      });
    if (path === '/api/v1/auth/credentials') return json(passkeys);
    return json({ error: 'not stubbed' }, 404);
  }) as typeof fetch;
  history.replaceState(history.state, '', search || window.location.pathname);
  await render(Account);
  await expect
    .element(page.getByText('demo-owner · signed in', { exact: false }))
    .toBeVisible();
  if (passkeys.length > 0)
    await expect
      .poll(() => document.getElementById('passkey-list')?.textContent)
      .toContain('Laptop');
  return sent;
}

afterEach(() => {
  session.kind = null;
  session.signedInWith = '';
  session.hasPasskey = null;
  session.picture = null;
  window.fetch = realFetch;
  history.replaceState(history.state, '', window.location.pathname);
});

async function accessible() {
  const { violations } = await axe.run(document.body, {
    rules: { region: { enabled: false } },
  });
  expect(violations.map((v) => v.id)).toEqual([]);
}

const toggle = () =>
  document.querySelector('input[type="checkbox"]') as HTMLInputElement;
const button = (name: string) =>
  document.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement;
const described = (el: Element) =>
  (el.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
    .join(' ');

for (const width of [390, 1280]) {
  test(`it says who is signed in and what both forges are, with nothing linked, at ${width}px`, async () => {
    await page.viewport(width, 900);
    await open();
    await expect
      .element(page.getByRole('heading', { level: 1, name: 'Account' }))
      .toBeVisible();
    await expect
      .element(page.getByText('Demo Owner', { exact: false }))
      .toBeVisible();
    expect(
      [...document.querySelectorAll('[data-forge] .badge')].map((b) =>
        b.textContent?.trim(),
      ),
    ).toEqual(['Not linked', 'Not linked']);
    await expect
      .element(page.getByText('Set up the GitHub App in', { exact: false }))
      .toBeVisible();
    await expect
      .element(
        page.getByText('Connect your Forgejo instance', { exact: false }),
      )
      .toBeVisible();
    await accessible();
  });
}

test('a linked account offers the sign-in toggle and Disconnect', async () => {
  await open({ settings: GITHUB });
  expect(
    document.querySelector('[data-forge="github"] .badge')?.textContent,
  ).toContain('Linked');
  expect(toggle().checked).toBe(false);
  expect(
    button('Disconnect from GitHub').getAttribute('aria-disabled'),
  ).toBeNull();
  expect(document.body.textContent).not.toContain('GitHub is your only way');
  await accessible();
});

test('the only passkey cannot be removed, and says why', async () => {
  const sent = await open();
  const remove = document.querySelector(
    '[data-passkey-id]',
  ) as HTMLButtonElement;
  await expect.poll(() => remove.getAttribute('aria-disabled')).toBe('true');
  expect(described(remove)).toContain(
    'This passkey is your only way to sign in',
  );
  remove.click();
  expect(sent.filter((s) => s.method === 'DELETE')).toEqual([]);
  await accessible();
});

test('the only linked account that signs in can neither be turned off nor disconnected', async () => {
  const sent = await open({
    settings: { ...GITHUB, githubSignInEnabled: true },
    passkeys: [],
  });
  await expect.poll(() => toggle().getAttribute('aria-disabled')).toBe('true');
  expect(described(toggle())).toContain('GitHub is your only way to sign in');
  expect(described(button('Disconnect from GitHub'))).toContain(
    'GitHub is your only way to sign in',
  );
  toggle().click();
  button('Disconnect from GitHub').click();
  expect(toggle().checked).toBe(true);
  expect(document.body.textContent).not.toContain('Confirm disconnect');
  expect(sent.filter((s) => s.method !== 'GET')).toEqual([]);
  await accessible();
});

// The header's account button draws the same picture from the session (#8450).
test('it keeps the picture for the account button, through a disconnect', async () => {
  const url = 'https://avatars.example.test/page.png';
  await open({
    settings: { ...GITHUB, githubAvatarUrl: url },
  });
  await expect.poll(() => session.picture).toEqual({ forge: 'github', url });
  const read = window.fetch;
  window.fetch = ((input: string, init?: RequestInit) => {
    if (init?.method === 'DELETE')
      return Promise.resolve(new Response(null, { status: 204 }));
    return input === '/api/v1/settings' ? json(NOTHING) : read(input, init);
  }) as typeof fetch;
  await page.getByRole('button', { name: 'Disconnect from GitHub' }).click();
  // Past the guard against a double click on Disconnect.
  const later = Date.now() + 5000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
  await page.getByRole('button', { name: /^Confirm disconnect/ }).click();
  await expect.poll(() => session.picture).toBeNull();
  clock.mockRestore();
});

test('nothing is locked for that with two ways in', async () => {
  await open({ settings: { ...GITHUB, githubSignInEnabled: true } });
  expect(toggle().getAttribute('aria-disabled')).toBeNull();
  expect(
    button('Disconnect from GitHub').getAttribute('aria-disabled'),
  ).toBeNull();
  const remove = document.querySelector(
    '[data-passkey-id]',
  ) as HTMLButtonElement;
  expect(remove.getAttribute('aria-disabled')).toBeNull();
});

test('a forge session may not disconnect while a passkey exists', async () => {
  await open({ settings: GITHUB, kind: 'forge' });
  await expect
    .poll(() => button('Disconnect from GitHub').getAttribute('aria-disabled'))
    .toBe('true');
  expect(described(button('Disconnect from GitHub'))).toContain(
    PASSKEY_REQUIRED,
  );
});

test('a forge session may disconnect while there is no passkey', async () => {
  await open({ settings: GITHUB, kind: 'forge', passkeys: [] });
  const disconnect = () => button('Disconnect from GitHub');
  // Locked until the list of passkeys has been read.
  await expect
    .poll(() => disconnect()?.getAttribute('aria-disabled'))
    .toBeNull();
  disconnect().click();
  await expect
    .poll(() => document.body.textContent)
    .toContain('Confirm disconnect');
});

test('a forge session with no passkey is told how it signs in', async () => {
  await open({
    settings: { ...GITHUB, githubSignInEnabled: true },
    passkeys: [],
    kind: 'forge',
  });
  await expect
    .element(
      page.getByText('No passkeys. You sign in with GitHub.', { exact: false }),
    )
    .toBeVisible();
});

test('a rejected sign-in warns and signs in again, returning here', async () => {
  const sent = await open({
    settings: { ...GITHUB, githubOAuthNeedsSignIn: true },
  });
  await expect
    .element(
      page.getByRole('group', { name: 'GitHub rejected the saved sign-in' }),
    )
    .toBeVisible();
  expect(
    document.querySelector('[data-forge="github"] .badge')?.textContent,
  ).toContain('Sign-in rejected');
  await page.getByRole('button', { name: 'Sign in again' }).click();
  await expect
    .poll(() => sent.find((s) => s.method === 'POST'))
    .toMatchObject({
      path: '/api/v1/connections/github',
      body: JSON.stringify({ returnTo: 'account' }),
    });
  await accessible();
});

test('a set-up App with no linked account offers Link GitHub, returning here', async () => {
  const sent = await open({
    settings: {
      ...NOTHING,
      githubAppConfigured: true,
      githubAppInstalled: true,
      githubOAuthConfigured: true,
    },
  });
  await page.getByRole('button', { name: 'Link GitHub' }).click();
  await expect
    .poll(() => sent.find((s) => s.method === 'POST'))
    .toMatchObject({ body: JSON.stringify({ returnTo: 'account' }) });
});

test('a linked account with no installation says the board has nothing to read', async () => {
  await open({ settings: { ...GITHUB, githubAppInstalled: false } });
  await expect
    .element(page.getByRole('link', { name: 'Install the App in Settings' }))
    .toHaveAttribute('href', '/settings.html#connections');
});

for (const width of [390, 768, 1280]) {
  test(`a forge session sees Add passkey locked with a reason at ${width}px`, async () => {
    await page.viewport(width, 900);
    await open({ kind: 'forge', settings: GITHUB });
    const add = document.querySelector(
      '#passkey-form button[type="submit"]',
    ) as HTMLButtonElement;
    await expect.poll(() => add.getAttribute('aria-disabled')).toBe('true');
    expect(add.disabled).toBe(false);
    expect(described(add)).toContain(PASSKEY_REQUIRED);
    await accessible();
  });

  test(`a forge session with no passkey may add one at ${width}px`, async () => {
    await page.viewport(width, 900);
    await open({ kind: 'forge', settings: GITHUB, passkeys: [] });
    const add = document.querySelector(
      '#passkey-form button[type="submit"]',
    ) as HTMLButtonElement;
    await expect.poll(() => add.getAttribute('aria-disabled')).toBeNull();
    expect(document.getElementById('passkey-add-locked')).toBeNull();
    await accessible();
  });

  test(`a forge session can't remove the last passkey at ${width}px`, async () => {
    await page.viewport(width, 900);
    await open({ kind: 'forge', settings: GITHUB });
    const remove = document.querySelector(
      '[data-passkey-id]',
    ) as HTMLButtonElement;
    expect(remove.disabled).toBe(false);
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    remove.focus();
    expect(document.activeElement).toBe(remove);
    expect(described(remove)).toBe(
      'You signed in with GitHub. To remove your last passkey, sign in with it first.',
    );
    await accessible();
  });
}

test('a list of passkeys that cannot be read says so', async () => {
  window.fetch = (() => json({}, 500)) as unknown as typeof fetch;
  await render(Account);
  await expect
    .element(page.getByText('could not load passkeys (500)', { exact: false }))
    .toBeVisible();
});

test('a refused removal shows why the server said no', async () => {
  await open({ settings: { ...GITHUB, githubSignInEnabled: true } });
  const read = window.fetch;
  window.fetch = ((input: string, init?: RequestInit) =>
    init?.method === 'DELETE'
      ? json({ error: 'add a passkey or allow another account first' }, 409)
      : read(input, init)) as typeof fetch;
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect
    .element(
      page.getByText('add a passkey or allow another account first', {
        exact: false,
      }),
    )
    .toBeVisible();
});

test('a failed link says why in that forge, once', async () => {
  await open({ search: '?error=needs_reconnect&forge=forgejo' });
  await expect
    .poll(
      () =>
        document.querySelector('[data-forge="forgejo"] [role="alert"]')
          ?.textContent,
    )
    .toBeTruthy();
  expect(window.location.search).toBe('');
});

// Disconnect moved here from Settings (#8451).
for (const width of [390, 768, 1280]) {
  test(`a forge session sees Disconnect locked with a reason at ${width}px`, async () => {
    await page.viewport(width, 900);
    await open({ kind: 'forge', settings: GITHUB });
    const disconnect = () => button('Disconnect from GitHub');
    await expect
      .poll(() => disconnect()?.getAttribute('aria-disabled'))
      .toBe('true');
    expect(disconnect().disabled).toBe(false);
    if (width === 390)
      expect(
        disconnect().getBoundingClientRect().height,
      ).toBeGreaterThanOrEqual(44);
    disconnect().focus();
    expect(document.activeElement).toBe(disconnect());
    disconnect().click();
    expect(document.body.textContent).not.toContain('Confirm disconnect');
    expect(described(disconnect())).toContain(PASSKEY_REQUIRED);
    await accessible();
  });
}

test('a linked GitHub account says it posts the Dependabot commands', async () => {
  await open({ settings: GITHUB });
  await expect
    .element(
      page.getByText('because Dependabot ignores a GitHub App', {
        exact: false,
      }),
    )
    .toBeVisible();
});
