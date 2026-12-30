import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Login from '../routes/login/+page.svelte';

// The sign-in card of a board that has an owner, over stand-in answers and with
// the browser's passkey prompt stood in for: what it asks, what it says when
// signing in fails, and when it switches to creating a passkey. Moved from
// tests/auth-single-user.spec.ts (#5931); what stays there needs the real
// server, a navigation or a real authenticator.

// The real one would take the test frame away.
vi.mock('#lib/data/sign-in.js', async (original) => ({
  ...(await original<typeof import('#lib/data/sign-in.js')>()),
  leaveSignIn: vi.fn(),
}));

const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const registration = (open: boolean) =>
  json({ open, reset: false, setupCodeRequired: false });

let registrationAnswer: () => Response;
let loginBeginAnswer: () => Response;
let answered: string[] = [];
let unstubbed: string[] = [];

// Notes each answer the page has read, so a test can look at what the page
// made of it rather than at what it showed before the answer came.
function noted(path: string, res: Response) {
  const read = res.json.bind(res);
  res.json = () =>
    read().finally(() => {
      answered.push(path);
    });
  return res;
}

function answer(path: string): Response {
  if (path === '/api/v1/auth/registration-status') return registrationAnswer();
  if (path === '/api/v1/auth/methods') return json({ oauth: [] });
  if (path === '/api/v1/auth/login/begin') return loginBeginAnswer();
  // The server refuses a visitor with no session: internal/api/health_test.go.
  if (path === '/api/version') return json({ error: 'unauthorized' }, 401);
  unstubbed.push(path);
  return json({ error: 'not stubbed' }, 404);
}

beforeEach(() => {
  registrationAnswer = () => registration(false);
  loginBeginAnswer = () => json({ publicKey: { challenge: 'AAAA' } });
  answered = [];
  unstubbed = [];
  vi.spyOn(window, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input), window.location.origin).pathname;
    return noted(path, answer(path));
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  expect(unstubbed).toEqual([]);
});

const signIn = () =>
  page.getByRole('button', { name: 'Sign in with a passkey' });
const create = () => page.getByRole('button', { name: 'Create a passkey' });
const status = () => page.getByRole('status');

// The card once the registration check has been read.
async function open() {
  await render(Login);
  await expect.element(signIn()).toBeVisible();
  await expect
    .poll(() => answered)
    .toContain('/api/v1/auth/registration-status');
}

const notRegistered = () =>
  json({ error: 'no passkey is registered yet' }, 404);

test('a signed-out visitor is shown no version', async () => {
  await open();

  await expect.poll(() => answered.includes('/api/v1/auth/methods')).toBe(true);
  await expect.element(page.getByRole('contentinfo')).toBeVisible();
  // The footer reads a body only from a 200, so give the refusal time to land.
  await new Promise((done) => setTimeout(done, 100));
  expect(document.querySelector('#footer-version')?.textContent?.trim()).toBe(
    '',
  );
});

test('the login page asks for no username, only a sign-in action', async () => {
  await open();

  expect(document.querySelectorAll('#login-form input')).toHaveLength(0);
});

test('a board with an owner offers no setup', async () => {
  await open();

  await expect
    .element(page.getByRole('heading', { level: 1 }))
    .toHaveTextContent('Sign in to Forge Board');
  expect(create().query()).toBeNull();
});

test('a second failed prompt in a row names the reset command', async () => {
  vi.spyOn(navigator.credentials, 'get').mockRejectedValue(
    new DOMException('', 'NotAllowedError'),
  );
  await open();

  await signIn().click();
  await expect
    .element(status())
    .toHaveTextContent('Sign-in was cancelled or timed out. Try again.');

  await signIn().click();
  await expect
    .poll(() => status().element().textContent)
    .toContain('forge-dashboard reset-passkeys');
  await expect.element(status()).toHaveClass(/error/);
});

test('after reset-passkeys, signing in switches to creating the first passkey', async () => {
  // The first check, made while the board still had its owner, answers closed:
  // the passkeys go while the page is open.
  let asked = 0;
  registrationAnswer = () => registration(asked++ > 0);
  loginBeginAnswer = notRegistered;
  await open();

  await signIn().click();

  await expect.element(create()).toBeVisible();
  await expect
    .element(status())
    .toHaveTextContent('No passkey is registered yet. Create the first one.');
});

test('a failed first registration check does not strand the visitor after a 404', async () => {
  // The check made when the page loads fails; the one made when sign-in
  // answers 404 gets through.
  let asked = 0;
  registrationAnswer = () => {
    if (asked++ === 0) throw new TypeError('Failed to fetch');
    return registration(true);
  };
  loginBeginAnswer = notRegistered;
  await render(Login);
  await expect.poll(() => asked).toBe(1);

  await signIn().click();

  await expect.element(create()).toBeVisible();
});

test('a limited address is told to wait, not that sign-in failed', async () => {
  // The limit itself is proved in the API tests.
  loginBeginAnswer = () =>
    json({ error: 'too many sign-in attempts, try again in 6 seconds' }, 429, {
      'Retry-After': '6',
    });
  await open();

  await signIn().click();

  await expect
    .element(status())
    .toHaveTextContent('Too many sign-in attempts. Try again in 6 seconds.');
  await expect.element(status()).toHaveClass(/error/);
});
