import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import LoginPage from './+page.svelte';

// The button that started a ceremony is disabled or gone by the time it ends,
// which drops keyboard focus to the body. It stays in the card instead (#6220).
// https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html

const realFetch = window.fetch;

// The board has an owner until `thenOpen` says it lost its passkeys while the
// page was open: the first status check answers closed, the next one open.
function serve(beginStatus: number, thenOpen = false) {
  let asked = 0;
  window.fetch = (async (input: RequestInfo | URL) =>
    String(input).includes('registration-status')
      ? new Response(
          JSON.stringify({
            open: thenOpen && asked++ > 0,
            reset: false,
            setupCodeRequired: false,
          }),
        )
      : new Response(JSON.stringify({ error: 'refused' }), {
          status: beginStatus,
        })) as unknown as typeof fetch;
}

beforeEach(() => serve(500));

afterEach(() => {
  window.fetch = realFetch;
});

const button = (name: string) => page.getByRole('button', { name });

async function press(name: string) {
  const target = button(name);
  await expect.element(target).toBeVisible();
  (target.element() as HTMLElement).focus();
  await target.click();
}

test('a failed sign-in moves focus to the error message', async () => {
  await render(LoginPage);
  await press('Sign in with a passkey');

  await expect.element(page.getByRole('status')).toHaveClass('error');
  await expect.element(page.getByRole('status')).toHaveFocus();
});

test('a sign-in that finds no passkey moves focus to Create a passkey', async () => {
  serve(404, true);
  await render(LoginPage);
  await press('Sign in with a passkey');

  await expect.element(button('Create a passkey')).toHaveFocus();
  await expect
    .element(page.getByRole('status'))
    .toHaveTextContent('No passkey is registered yet. Create the first one.');
});

for (const [width, height] of [
  [390, 844],
  [768, 1024],
  [1280, 800],
] as const) {
  test(`the card with a focused error is axe clean at ${width}px`, async () => {
    await page.viewport(width, height);
    await render(LoginPage);
    await press('Sign in with a passkey');
    await expect.element(page.getByRole('status')).toHaveFocus();

    // The card only: the page's landmarks are #6222's.
    const results = await axe.run('.auth-wrap', {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    expect(results.violations).toEqual([]);
  });
}
