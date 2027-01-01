import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from './+page.svelte';

// The Deployments tab's code is loaded when the tab is first shown. While it
// is on the way the panel shows the page's skeleton, not nothing.

vi.mock(
  '#lib/features/deployments/DeploymentsPanel.svelte',
  () => new Promise(() => {}),
);

const realFetch = window.fetch;

afterEach(() => {
  window.fetch = realFetch;
  history.replaceState(history.state, '', location.pathname + location.search);
});

test('a Deployments tab that is still loading says so', async () => {
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
  history.replaceState(history.state, '', '#deployments');
  const screen = await render(Branches);

  await expect
    .element(page.getByText('Loading deployments'))
    .toBeInTheDocument();
  expect(
    screen.container.querySelector('.mb-tab [aria-busy="true"]'),
  ).not.toBeNull();
});
