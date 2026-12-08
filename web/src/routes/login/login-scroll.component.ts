import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import LoginPage from './+page.svelte';

// When the card and footer fit, the page has nothing to scroll to (#6216).
// The app's body padding makes room for the signed-in pages' bottom nav, which
// this page lacks.

const realFetch = window.fetch;

beforeEach(() => {
  window.fetch = (async () =>
    new Response(JSON.stringify({ open: false }), {
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
});

for (const [width, height] of [
  [390, 844],
  [768, 1024],
  [1280, 800],
] as const) {
  test(`the page does not scroll at ${width}x${height}`, async () => {
    await page.viewport(width, height);
    await render(LoginPage);
    await expect
      .element(page.getByRole('button', { name: 'Sign in with a passkey' }))
      .toBeVisible();

    expect(document.documentElement.scrollHeight).toBe(window.innerHeight);
  });
}
