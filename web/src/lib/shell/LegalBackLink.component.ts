import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { session } from '../session-state.svelte';
import LegalBackLink from './LegalBackLink.svelte';

// The way out of Disclaimer and Privacy: a real link, named for where it goes,
// with a target a thumb can hit (#6657).

afterEach(() => {
  session.signedIn = null;
  sessionStorage.clear();
});

const link = () => page.getByRole('link', { name: /^Back to/ });

test('a signed-out visitor is offered the sign-in page', async () => {
  session.signedIn = false;
  await render(LegalBackLink);

  await expect.element(link()).toHaveTextContent('Back to sign in');
  await expect.element(link()).toHaveAttribute('href', '/login.html');
});

test('opened directly, it goes to the front page', async () => {
  session.signedIn = true;
  await render(LegalBackLink);

  await expect.element(link()).toHaveTextContent('Back to Forge Board');
  await expect.element(link()).toHaveAttribute('href', '/');
});

test('draws nothing until it knows whether anyone is signed in', async () => {
  await render(LegalBackLink);

  await expect.element(link()).not.toBeInTheDocument();
});

test('the target is 44px tall, the chevron is hidden from assistive tech', async () => {
  session.signedIn = true;
  await render(LegalBackLink);

  const el = link().element() as HTMLElement;
  expect(el.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(el.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  expect(getComputedStyle(el).textDecorationLine).toBe('underline');
});

test('it takes keyboard focus and has no axe violations', async () => {
  session.signedIn = true;
  const { container } = await render(LegalBackLink);

  (link().element() as HTMLElement).focus();
  await expect.element(link()).toHaveFocus();
  const results = await axe.run(container);
  expect(results.violations).toEqual([]);
});
