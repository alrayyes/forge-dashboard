import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFetch } from '../../../.storybook/mock-fetch.js';
import type { Schema } from '../../lib/data/api.js';
import {
  signInForgesFixture as both,
  firstSignInForgeFixture as first,
  secondSignInForgeFixture as second,
} from '../../lib/features/connections/index.js';
import LoginPage from './+page.svelte';

// The forge buttons and the error banner on the login page. The mapping of
// each code to its sentence is login-oauth.test.ts; this is what a person
// sees and can do. Bodies are typed from the contract, so a field that moves
// fails the type check.

const methods = (
  oauth: Schema<'AuthMethods'>['oauth'],
): Schema<'AuthMethods'> => ({
  passkey: true,
  registrationOpen: false,
  oauth,
});

let restore = () => {};
afterEach(() => {
  restore();
  history.replaceState(null, '', '/');
});
beforeEach(() => history.replaceState(null, '', '/'));

function serve(
  oauth: Schema<'AuthMethods'>['oauth'],
  begin: {
    status?: number;
    body?: unknown;
    headers?: Record<string, string>;
    onCall?: (body: string) => void;
  } = {},
) {
  restore = mockFetch([
    {
      match: /registration-status/,
      body: { open: false, reset: false, setupCodeRequired: false },
    },
    { match: /auth\/methods/, body: methods(oauth) },
    {
      match: /oauth\/.+\/begin/,
      status: begin.status ?? 200,
      body:
        begin.body ??
        ({ url: '#consent' } satisfies Schema<'AuthOAuthBeginResponse'>),
      headers: begin.headers,
      onCall: begin.onCall,
    },
  ]);
}

test('with no forge on offer the card has no divider and no forge button', async () => {
  serve([]);
  await render(LoginPage);
  await expect
    .element(page.getByRole('button', { name: 'Sign in with a passkey' }))
    .toBeVisible();
  await expect
    .poll(() => document.querySelector('[role="separator"]'))
    .toBeNull();
  expect(
    page
      .getByRole('button', { name: /^Sign in with (?!a passkey)/ })
      .elements(),
  ).toHaveLength(0);
});

test('each forge on offer gets a button of 44px or more, with a decorative icon', async () => {
  serve(both);
  await render(LoginPage);
  for (const name of [
    `Sign in with ${first.label}`,
    `Sign in with ${second.label}`,
  ]) {
    const button = page.getByRole('button', { name });
    await expect.element(button).toBeVisible();
    const el = button.element() as HTMLElement;
    expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(el.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  }
});

test('the passkey button carries the vendored passkey icon', async () => {
  serve([]);
  await render(LoginPage);
  const el = page
    .getByRole('button', { name: 'Sign in with a passkey' })
    .element() as HTMLElement;
  const svg = el.querySelector('svg');
  expect(svg?.getAttribute('aria-hidden')).toBe('true');
  expect(svg?.getAttribute('viewBox')).toBe('0 -960 960 960');
  expect(svg?.getAttribute('fill')).toBe('currentColor');
  expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
});

test('pressing a forge button posts to its begin route and goes to the url', async () => {
  let body = '';
  serve(both, { onCall: (b) => (body = b) });
  await render(LoginPage);
  await userEvent.click(
    page.getByRole('button', { name: `Sign in with ${second.label}` }),
  );
  await expect.poll(() => window.location.hash).toBe('#consent');
  expect(JSON.parse(body)).toEqual({});
});

test('a persisted pageshow after leaving for the forge makes the page usable again', async () => {
  serve(both);
  await render(LoginPage);
  const forgeButton = page.getByRole('button', {
    name: `Sign in with ${first.label}`,
  });
  const passkeyButton = page.getByRole('button', {
    name: 'Sign in with a passkey',
  });
  await userEvent.click(forgeButton);
  await expect.poll(() => window.location.hash).toBe('#consent');
  // While the hand-off runs nothing else on the card can be started.
  await expect.element(forgeButton).toBeDisabled();
  await expect.element(passkeyButton).toBeDisabled();
  // Back from the forge with the page restored from the back-forward cache.
  window.dispatchEvent(
    new PageTransitionEvent('pageshow', { persisted: true }),
  );
  await expect.element(forgeButton).toBeEnabled();
  await expect.element(passkeyButton).toBeEnabled();
});

test('a pageshow that is not a restore leaves the hand-off alone', async () => {
  serve(both);
  await render(LoginPage);
  const forgeButton = page.getByRole('button', {
    name: `Sign in with ${first.label}`,
  });
  await userEvent.click(forgeButton);
  await expect.poll(() => window.location.hash).toBe('#consent');
  window.dispatchEvent(
    new PageTransitionEvent('pageshow', { persisted: false }),
  );
  await expect.element(forgeButton).toBeDisabled();
});

test('an error from the callback is announced once, already naming the forge', async () => {
  history.replaceState(null, '', `/?error=access_denied&forge=${first.forge}`);
  const release = Promise.withResolvers<void>();
  const registrationAsked = Promise.withResolvers<void>();
  restore = mockFetch([
    {
      match: /registration-status/,
      body: { open: false, reset: false, setupCodeRequired: false },
      onCall: () => registrationAsked.resolve(),
    },
    { match: /auth\/methods/, body: methods(both), until: release.promise },
  ]);
  // Every text the alert has held, recorded from before the page loads.
  const texts: string[] = [];
  const record = () => {
    const text = document.querySelector('#forge-problem')?.textContent?.trim();
    if (text && texts.at(-1) !== text) texts.push(text);
  };
  const observer = new MutationObserver(record);
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  try {
    await render(LoginPage);
    // The page has started loading and is waiting for the forge list.
    await registrationAsked.promise;
    expect(document.querySelector('#forge-problem')).toBeNull();
    release.resolve();
    const alert = page.getByRole('alert');
    await expect.element(alert).toHaveFocus();
    record();
    expect(texts).toEqual([`Sign-in was cancelled on ${first.label}.`]);
  } finally {
    observer.disconnect();
  }
});

test('an error with no forge list falls back to the general wording', async () => {
  history.replaceState(null, '', `/?error=access_denied&forge=${first.forge}`);
  restore = mockFetch([
    {
      match: /registration-status/,
      body: { open: false, reset: false, setupCodeRequired: false },
    },
    { match: /auth\/methods/, status: 500, body: { error: 'internal' } },
  ]);
  await render(LoginPage);
  const alert = page.getByRole('alert');
  await expect
    .poll(() => (alert.element() as HTMLElement).textContent)
    .toContain('Sign-in was cancelled on that forge.');
  await expect.element(alert).toHaveFocus();
});

test('where the visitor was going travels as next', async () => {
  let body = '';
  history.replaceState(null, '', '/?next=%2Fissues.html');
  serve(both, { onCall: (b) => (body = b) });
  await render(LoginPage);
  await userEvent.click(
    page.getByRole('button', { name: `Sign in with ${first.label}` }),
  );
  await expect.poll(() => body).not.toBe('');
  expect(JSON.parse(body)).toEqual({ next: '/issues.html' });
});

test('a 429 shows the wait in an alert and takes focus', async () => {
  serve(both, {
    status: 429,
    body: { error: 'rate_limited' },
    headers: { 'Retry-After': '45' },
  });
  await render(LoginPage);
  await userEvent.click(
    page.getByRole('button', { name: `Sign in with ${first.label}` }),
  );
  const alert = page.getByRole('alert');
  await expect
    .element(alert)
    .toHaveTextContent('Too many sign-in attempts. Try again in 45 seconds.');
  await expect.element(alert).toHaveFocus();
});

const codes: [string, string][] = [
  ['access_denied', `Sign-in was cancelled on ${first.label}.`],
  ['invalid_state', 'Sign-in timed out. Try again.'],
  ['grant_exists', 'then sign in again.'],
  ['not_linked', "That account isn't linked to this board."],
  [
    'not_available',
    `${first.label} sign-in isn't available right now. Use a passkey.`,
  ],
  ['no_account', 'Register a passkey first.'],
  ['exchange_failed', `${first.label} sign-in isn't available right now.`],
  ['account_unreadable', `${first.label} sign-in isn't available right now.`],
  ['forge_unreachable', `${first.label} sign-in isn't available right now.`],
  ['rate_limited', 'Too many sign-in attempts.'],
  ['internal', "Sign-in didn't work. Try again, or use a passkey."],
];
for (const [code, text] of codes) {
  test(`?error=${code} shows its message in an alert with focus`, async () => {
    history.replaceState(null, '', `/?error=${code}&forge=${first.forge}`);
    serve(both);
    await render(LoginPage);
    const alert = page.getByRole('alert');
    await expect
      .poll(() => (alert.element() as HTMLElement).textContent)
      .toContain(text);
    await expect.element(alert).toHaveFocus();
  });
}

test('a not_linked message names no account', async () => {
  history.replaceState(
    null,
    '',
    `/?error=not_linked&forge=${first.forge}&login=mallory`,
  );
  serve(both);
  await render(LoginPage);
  await expect.element(page.getByRole('alert')).toBeVisible();
  expect(document.body.textContent).not.toContain('mallory');
});

for (const [width, height] of [
  [390, 844],
  [768, 1024],
  [1280, 800],
] as const) {
  test(`the card with two forges and an error is axe clean and fits at ${width}px`, async () => {
    await page.viewport(width, height);
    history.replaceState(
      null,
      '',
      `/?error=access_denied&forge=${second.forge}`,
    );
    serve(both);
    await render(LoginPage);
    await expect
      .element(
        page.getByRole('button', { name: `Sign in with ${second.label}` }),
      )
      .toBeVisible();
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent(`Sign-in was cancelled on ${second.label}.`);
    const results = await axe.run('.auth-wrap', {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    });
    expect(results.violations).toEqual([]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    expect(document.documentElement.scrollHeight).toBeLessThanOrEqual(height);
  });
}
