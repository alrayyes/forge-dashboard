import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import LoginPage from './+page.svelte';

// A board with no owner asks to be set up, not signed in to (#8477).
// https://web.dev/articles/passkey-registration

const realFetch = window.fetch;
const realCredential = window.PublicKeyCredential;
const realCreate = navigator.credentials.create;

let open = true;
let beginStatus = 200;
let begins = 0;

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

beforeEach(() => {
  history.replaceState(null, '', '/');
  open = true;
  beginStatus = 200;
  begins = 0;
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('registration-status')) return reply({ open });
    if (url.includes('auth/methods'))
      return reply({ passkey: !open, registrationOpen: open, oauth: [] });
    if (url.includes('register/begin')) {
      begins++;
      if (beginStatus !== 200) {
        open = false;
        return reply({ error: 'registration is closed' }, beginStatus);
      }
      return reply({ publicKey: { challenge: 'AA', user: { id: 'AA' } } });
    }
    return reply({ error: 'unexpected' }, 500);
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  window.PublicKeyCredential = realCredential;
  navigator.credentials.create = realCreate;
});

// A passkey prompt the test cancels when it likes.
function holdPrompt() {
  let cancel = () => {};
  const create = vi.fn(
    () =>
      new Promise<Credential | null>((_, reject) => {
        cancel = () => reject(new DOMException('no', 'NotAllowedError'));
      }),
  );
  navigator.credentials.create = create;
  return { create, cancel: () => cancel() };
}

const create = () => page.getByRole('button', { name: 'Create a passkey' });
const heading = () => page.getByRole('heading', { level: 1 });
const line = () => page.getByRole('status');

async function expectAccessible() {
  const results = await axe.run('.auth-wrap', {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(results.violations).toEqual([]);
}

test('a board with no owner offers only a passkey', async () => {
  await render(LoginPage);

  await expect.element(heading()).toHaveTextContent('Set up Forge Board');
  await expect
    .element(
      page.getByText(
        "Choose how you'll sign in. Whoever finishes this step owns the board.",
      ),
    )
    .toBeVisible();
  await expect.element(create()).toBeEnabled();
  expect(document.querySelectorAll('.auth-card button')).toHaveLength(1);
  expect(document.querySelectorAll('.auth-card input')).toHaveLength(0);
  expect(document.title).toBe('Set up — Forge Board');
  await expectAccessible();
});

test('a board with an owner keeps the sign-in screen', async () => {
  open = false;
  await render(LoginPage);

  await expect
    .element(page.getByRole('button', { name: 'Sign in with a passkey' }))
    .toBeVisible();
  await expect.element(heading()).toHaveTextContent('Sign in to Forge Board');
  expect(create().elements()).toHaveLength(0);
});

test('the button waits for the prompt, then says it was cancelled', async () => {
  const prompt = holdPrompt();
  await render(LoginPage);
  const button = () =>
    document.querySelector('#register-submit') as HTMLElement;
  await expect.element(create()).toBeVisible();
  button().focus();
  button().click();

  const waiting = page.getByRole('button', {
    name: 'Waiting for your passkey…',
  });
  await expect.element(waiting).toHaveFocus();
  await expect.element(waiting).toHaveAttribute('aria-disabled', 'true');
  await expect.poll(() => prompt.create.mock.calls.length).toBe(1);
  button().click();
  await expectAccessible();
  prompt.cancel();

  await expect
    .element(line())
    .toHaveTextContent('No passkey was created. Try again.');
  await expect.element(create()).toHaveFocus();
  await expect.element(create()).not.toHaveAttribute('aria-disabled');
  expect(begins).toBe(1);
  await expectAccessible();

  button().click();
  await expect.poll(() => begins).toBe(2);
});

test('a browser with no passkey support is told so', async () => {
  // @ts-expect-error what a browser without WebAuthn looks like
  window.PublicKeyCredential = undefined;
  await render(LoginPage);

  await expect.element(create()).toBeDisabled();
  await expect
    .element(create())
    .toHaveAccessibleDescription("This browser doesn't support passkeys.");
  await expect
    .element(page.getByText("This browser doesn't support passkeys."))
    .toBeVisible();
  await expectAccessible();
});

test('somebody else finishing first leads to sign in', async () => {
  beginStatus = 403;
  await render(LoginPage);
  await create().click();

  await expect
    .element(heading())
    .toHaveTextContent('This board already has an owner');
  await expect.element(heading()).toHaveFocus();
  await expect
    .element(
      page.getByText(
        'Someone finished setting it up while this page was open. Sign in if that was you.',
      ),
    )
    .toBeVisible();
  await expectAccessible();

  await page.getByRole('button', { name: 'Go to sign in' }).click();
  await expect.element(heading()).toHaveTextContent('Sign in to Forge Board');
  await expect
    .element(page.getByRole('button', { name: 'Sign in with a passkey' }))
    .toHaveFocus();
});
