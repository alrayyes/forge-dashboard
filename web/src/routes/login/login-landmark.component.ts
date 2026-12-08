import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import LoginPage from './+page.svelte';

// A screen reader user can jump to the card: it is the page's main (#6222).
// https://www.w3.org/WAI/WCAG22/Understanding/info-and-relationships.html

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
  test(`the card is in the one main landmark at ${width}px`, async () => {
    await page.viewport(width, height);
    await render(LoginPage);

    await expect
      .element(page.getByRole('main'))
      .toContainElement(
        page.getByRole('button', { name: 'Sign in with a passkey' }).element(),
      );
    // The whole document: both landmark rules judge the page, not one element.
    const landmarks = await axe.run(document, {
      runOnly: ['landmark-one-main', 'region'],
    });
    expect(landmarks.violations).toEqual([]);

    const wcag = await axe.run('.auth-wrap', {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    expect(wcag.violations).toEqual([]);
  });
}
