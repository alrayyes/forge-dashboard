import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFetch } from '../../../.storybook/mock-fetch.js';
import { signInForgesFixture as both } from '../../lib/features/connections/index.js';
import LoginPage from './+page.svelte';

// What the card says it is for, and the status line that takes no room until
// it has something to say (#6218).
// https://www.w3.org/WAI/WCAG22/Techniques/aria/ARIA22

const SIGN_IN =
  'Use the passkey on this device, or scan a QR code with your phone.';
const REGISTER =
  "Registering creates a passkey for this board. You'll sign in with it from now on.";

let restore = () => {};
afterEach(() => restore());
beforeEach(() => history.replaceState(null, '', '/'));

function serve(oauth: typeof both | [] = []) {
  restore = mockFetch([
    { match: /registration-status/, body: { open: true } },
    {
      match: /auth\/methods/,
      body: { passkey: true, registrationOpen: false, oauth },
    },
    { match: /login\/begin/, status: 500, body: { error: 'internal' } },
  ]);
}

const subtitle = () =>
  document
    .querySelector('.auth-card p.sub')
    ?.textContent?.replace(/\s+/g, ' ')
    .trim();

test('the heading says what to do, in both modes', async () => {
  serve();
  await render(LoginPage);
  const heading = page.getByRole('heading', { level: 1 });
  await expect.element(heading).toHaveTextContent('Sign in to Forge Board');
  await userEvent.click(
    page.getByRole('button', { name: 'Register a new passkey instead' }),
  );
  await expect.element(heading).toHaveTextContent('Sign in to Forge Board');
});

test('sign-in mode and register mode each have their own subtitle', async () => {
  serve();
  await render(LoginPage);
  await expect.poll(subtitle).toBe(SIGN_IN);
  await userEvent.click(
    page.getByRole('button', { name: 'Register a new passkey instead' }),
  );
  await expect.poll(subtitle).toBe(REGISTER);
});

test('the subtitle is the same with a forge button on the card', async () => {
  serve(both);
  await render(LoginPage);
  await expect
    .element(
      page.getByRole('button', { name: `Sign in with ${both[0]?.label}` }),
    )
    .toBeVisible();
  expect(subtitle()).toBe(SIGN_IN);
});

test('the empty status line takes no room, and stays to announce', async () => {
  serve();
  await render(LoginPage);
  const line = document.querySelector('#status') as HTMLElement;
  const style = getComputedStyle(line);
  expect(line.getAttribute('role')).toBe('status');
  expect(style.display).not.toBe('none');
  expect(style.visibility).toBe('visible');
  expect(line.getBoundingClientRect().height).toBe(0);
  expect([style.marginTop, style.marginBottom]).toEqual(['0px', '0px']);

  await userEvent.click(
    page.getByRole('button', { name: 'Sign in with a passkey' }),
  );
  // The same node gets the text: one added with it would not be announced.
  await expect.poll(() => line.textContent?.trim()).not.toBe('');
  expect(line.isConnected).toBe(true);
  expect(line.getBoundingClientRect().height).toBeGreaterThan(0);
  expect(style.marginTop).toBe('14px');
});
