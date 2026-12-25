import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { leaveSignIn } from '#lib/data/sign-in.js';
import LoginPage from './+page.svelte';

// The real one would take the test frame away.
vi.mock('#lib/data/sign-in.js', async (original) => ({
  ...(await original<typeof import('#lib/data/sign-in.js')>()),
  leaveSignIn: vi.fn(),
}));

// A board with no owner asks to be set up, not signed in to (#8477).
// https://web.dev/articles/passkey-registration

const realFetch = window.fetch;
const realCredential = window.PublicKeyCredential;
const realCreate = navigator.credentials.create;

let open = true;
let beginStatus = 200;
let begins = 0;
// What a reset board holds: the code it printed, and whether this browser has
// entered it.
let reset = false;
let passed = false;
let codeAnswer: { status: number; body: unknown; retryAfter?: string };
let beginBody: unknown;
let codes: string[] = [];
// Setup held, by this browser or another, and what starting a hold answers.
let holding: string | undefined;
let heldUntil: string | undefined;
let holdStatus = 200;
let holds: unknown[] = [];

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function answerCode(init?: RequestInit) {
  codes.push((JSON.parse(String(init?.body)) as { code: string }).code);
  if (codeAnswer.status === 204) {
    passed = true;
    return new Response(null, { status: 204 });
  }
  return new Response(JSON.stringify(codeAnswer.body), {
    status: codeAnswer.status,
    headers: codeAnswer.retryAfter
      ? { 'Retry-After': codeAnswer.retryAfter }
      : {},
  });
}

function answerStatus() {
  return reply({
    open,
    reset,
    setupCodeRequired: reset && !passed,
    holding,
    heldUntil,
  });
}

function answerHold(init?: RequestInit) {
  holds.push(JSON.parse(String(init?.body)));
  if (holdStatus === 409) {
    heldUntil = '2026-01-02T14:32:00Z';
    return reply({ error: 'held', code: 'setup_held', heldUntil }, 409);
  }
  if (holdStatus !== 200) return reply({ error: 'no can do' }, holdStatus);
  return reply({ forge: 'forgejo', expiresAt: '2026-01-02T14:32:00Z' });
}

beforeEach(() => {
  history.replaceState(null, '', '/');
  open = true;
  beginStatus = 200;
  begins = 0;
  reset = false;
  passed = false;
  codes = [];
  vi.mocked(leaveSignIn).mockClear();
  holding = undefined;
  heldUntil = undefined;
  holdStatus = 200;
  holds = [];
  codeAnswer = { status: 204, body: null };
  beginBody = { error: 'registration is closed' };
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('registration-status')) return answerStatus();
    if (url.includes('auth/setup-hold')) return answerHold(init);
    if (url.includes('auth/setup-code')) return answerCode(init);
    if (url.includes('auth/methods'))
      return reply({ passkey: !open, registrationOpen: open, oauth: [] });
    if (url.includes('register/begin')) {
      begins++;
      if (beginStatus !== 200) {
        open = reset;
        return reply(beginBody, beginStatus);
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

const forgejo = () => page.getByRole('button', { name: 'Set up with Forgejo' });
const github = () => page.getByRole('button', { name: 'Set up with GitHub' });

test('a board with no owner offers a passkey, GitHub or Forgejo', async () => {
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
  await expect.element(github()).toBeEnabled();
  await expect.element(forgejo()).toBeEnabled();
  await expect
    .element(
      page.getByText('One is enough. You can add the others later in Account.'),
    )
    .toBeVisible();
  expect(document.querySelectorAll('.auth-card button')).toHaveLength(3);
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
    .toHaveTextContent(
      'No passkey was created. Try again, or choose another way.',
    );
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
    .toHaveAccessibleDescription(
      "This browser doesn't support passkeys. Use GitHub or Forgejo instead.",
    );
  await expect.element(github()).toBeEnabled();
  await expect.element(forgejo()).toBeEnabled();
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

test('choosing GitHub takes the hold', async () => {
  await render(LoginPage);
  await github().click();

  await expect.poll(() => holds).toEqual([{ forge: 'github' }]);
  await expect
    .poll(() => vi.mocked(leaveSignIn).mock.calls)
    .toEqual([['/setup']]);
});

test('choosing Forgejo takes the hold', async () => {
  holdStatus = 500;
  await render(LoginPage);
  await forgejo().click();

  await expect.poll(() => holds).toEqual([{ forge: 'forgejo' }]);
  await expect.element(line()).toHaveTextContent('no can do');
  await expect.element(forgejo()).toBeEnabled();
});

test('the hold leads to the setup page', async () => {
  await render(LoginPage);
  await forgejo().click();

  await expect
    .poll(() => vi.mocked(leaveSignIn).mock.calls)
    .toEqual([['/setup']]);
});

test('the browser that holds setup goes back to it', async () => {
  holding = 'forgejo';
  await render(LoginPage);

  await expect
    .poll(() => vi.mocked(leaveSignIn).mock.calls)
    .toEqual([['/setup']]);
});

test('a browser that was beaten to it is told until when', async () => {
  holdStatus = 409;
  await render(LoginPage);
  await forgejo().click();

  await expect
    .element(heading())
    .toHaveTextContent('Setup is open in another browser');
  await expect.element(heading()).toHaveFocus();
});

test('setup held elsewhere offers only to check again', async () => {
  heldUntil = '2026-01-02T14:32:00Z';
  await render(LoginPage);

  const time = new Date(heldUntil).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
  await expect
    .element(
      page.getByText(
        `If that's you, carry on there. Otherwise you can start here after ${time}.`,
      ),
    )
    .toBeVisible();
  expect(create().elements()).toHaveLength(0);
  expect(forgejo().elements()).toHaveLength(0);
  await expectAccessible();

  heldUntil = undefined;
  await page.getByRole('button', { name: 'Check again' }).click();
  await expect.element(heading()).toHaveTextContent('Set up Forge Board');
});

const codeField = () => page.getByRole('textbox', { name: 'Setup code' });
const submitCode = () => page.getByRole('button', { name: 'Continue' });

test('a reset board asks for the code before anything else', async () => {
  reset = true;
  await render(LoginPage);

  await expect.element(heading()).toHaveTextContent('Enter your setup code');
  await expect
    .element(
      page.getByText(
        'This board was reset. The reset command printed a code on the server when it ran.',
      ),
    )
    .toBeVisible();
  await expect.element(codeField()).toHaveValue('');
  await expect
    .element(codeField())
    .toHaveAccessibleDescription('It works once');
  expect(create().elements()).toHaveLength(0);
  expect(document.title).toBe('Set up — Forge Board');
  await expectAccessible();
});

test('a wrong code empties the field, focuses it and says so', async () => {
  reset = true;
  codeAnswer = {
    status: 403,
    body: { error: "that code didn't work", code: 'setup_code_refused' },
  };
  await render(LoginPage);
  await codeField().fill('AAAA-AAAA-AAAA-AAAA');
  await submitCode().click();

  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(
      "That code didn't work. Check it, or run the reset command again for a new one.",
    );
  await expect.element(codeField()).toHaveValue('');
  await expect.element(codeField()).toHaveFocus();
  await expect.element(codeField()).toHaveAttribute('aria-invalid', 'true');
  expect(codes).toEqual(['AAAA-AAAA-AAAA-AAAA']);
  await expectAccessible();
});

test('too many tries says how long to wait', async () => {
  reset = true;
  codeAnswer = {
    status: 429,
    body: { error: 'too many tries, try again in 5 minutes' },
    retryAfter: '300',
  };
  await render(LoginPage);
  await codeField().fill('AAAA-AAAA-AAAA-AAAA');
  await submitCode().click();

  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('Too many tries. Try again in 5 minutes.');
});

test('an empty field sends nothing, so it costs no try', async () => {
  reset = true;
  await render(LoginPage);
  await submitCode().click();

  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('Enter the code first.');
  expect(codes).toEqual([]);
});

test('the right code leads to creating a passkey', async () => {
  reset = true;
  await render(LoginPage);
  await codeField().fill('AAAA-AAAA-AAAA-AAAA');
  await submitCode().click();

  await expect.element(heading()).toHaveTextContent('Set up Forge Board');
  await expect
    .element(
      page.getByText(
        "Your settings are still here. Choose how you'll sign in from now on.",
      ),
    )
    .toBeVisible();
  await expect.element(create()).toHaveFocus();
  await expectAccessible();
});

test('a browser whose code ran out is asked for a new one', async () => {
  reset = true;
  passed = true;
  beginStatus = 403;
  beginBody = {
    error: 'enter the setup code first',
    code: 'setup_code_required',
  };
  await render(LoginPage);
  await create().click();

  await expect.element(heading()).toHaveTextContent('Enter your setup code');
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent(
      'This browser needs a new code. Run the reset command again to get one.',
    );
});
