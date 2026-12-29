import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';

// The Deployments tab's code is loaded when the tab is first shown. A load that
// fails has to say so, not leave an empty panel.

vi.mock('./deployments/DeploymentsPanel.svelte', () => {
  throw new Error('load failed');
});

const realFetch = window.fetch;

afterEach(() => {
  window.fetch = realFetch;
  history.replaceState(history.state, '', location.pathname + location.search);
});

test('a Deployments tab that cannot load says what to do', async () => {
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
  history.replaceState(history.state, '', '#deployments');
  await render(Branches);

  await expect
    .element(page.getByRole('alert').getByText('Couldn’t load this tab.'))
    .toBeVisible();
  await expect
    .element(page.getByRole('button', { name: 'Retry' }))
    .toBeVisible();
});
