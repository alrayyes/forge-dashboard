import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  type MockRoute,
  mockFetch,
} from '../../../../.storybook/mock-fetch.js';
import ConnectionSignInToggle from './ConnectionSignInToggle.svelte';

// What the toggle shows for each answer. Which request goes out, and what each
// answer means, is sign-in-opt-in.test.ts.

let restore = () => {};
afterEach(() => restore());

const answer = (...routes: MockRoute[]) => {
  restore = mockFetch(routes);
};

const box = () =>
  page.getByRole('checkbox', {
    name: 'Allow signing in to the dashboard with this GitHub account',
  });

test('is off unless the server says it is on', async () => {
  render(ConnectionSignInToggle, { forge: 'github' });

  await expect.element(box()).not.toBeChecked();
});

test('stays as pressed once saved, and says so', async () => {
  const sent: string[] = [];
  answer({
    match: /\/sign-in$/,
    status: 204,
    onCall: (body) => sent.push(body),
  });
  render(ConnectionSignInToggle, { forge: 'github' });

  await box().click();

  await expect.element(page.getByRole('status')).toHaveTextContent('Saved.');
  await expect.element(box()).toBeChecked();
  expect(sent).toEqual(['{"enabled":true}']);
});

test('goes back to what the server holds when refused', async () => {
  answer(
    {
      match: /\/sign-in$/,
      status: 409,
      body: { error: 'register a passkey first' },
    },
    { match: /\/settings\/summary/, body: { githubSignInEnabled: true } },
  );
  render(ConnectionSignInToggle, { forge: 'github', enabled: true });

  await box().click();

  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('Not saved: register a passkey first.');
  await expect.element(box()).toBeChecked();
});

test('does nothing while the page is writing', async () => {
  const sent: string[] = [];
  answer({
    match: /\/sign-in$/,
    status: 204,
    onCall: (body) => sent.push(body),
  });
  render(ConnectionSignInToggle, { forge: 'github', blocked: true });

  await box().click({ force: true });

  await expect.element(box()).not.toBeChecked();
  expect(sent).toEqual([]);
});
