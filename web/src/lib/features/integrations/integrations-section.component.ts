import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import IntegrationsSection from './IntegrationsSection.svelte';

// The Integrations section reads its own passkeys and API tokens and says
// what happened beside the card it happened in (#6997).
const realFetch = window.fetch;

afterEach(() => {
  window.fetch = realFetch;
});

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

test('a passkey that is the only one cannot be removed', async () => {
  window.fetch = ((input: string) =>
    String(input).endsWith('/credentials')
      ? json([{ id: 'k1', label: 'Laptop', createdAt: '2026-01-01T00:00:00Z' }])
      : json([])) as unknown as typeof fetch;
  await render(IntegrationsSection);
  await expect
    .element(page.getByRole('button', { name: 'Remove' }))
    .toBeDisabled();
  await expect.element(page.getByText('No API tokens yet.')).toBeVisible();
});

test('a generated token is shown in full, once', async () => {
  window.fetch = ((_: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? json({ token: 'the-new-token', label: 'ci' }, 201)
      : json([])) as unknown as typeof fetch;
  await render(IntegrationsSection);
  await userEvent.fill(page.getByLabelText('Label for the new token'), 'ci');
  await userEvent.click(page.getByRole('button', { name: 'Generate' }));
  await expect
    .element(page.getByLabelText('New token — copy it now'))
    .toHaveValue('the-new-token');
  await expect.element(page.getByText('Generated "ci".')).toBeVisible();
});

test('a list that cannot be read says so', async () => {
  window.fetch = (() => json({}, 500)) as unknown as typeof fetch;
  await render(IntegrationsSection);
  await expect
    .element(page.getByText('could not load passkeys (500)'))
    .toBeVisible();
  await expect
    .element(page.getByText('could not load api tokens (500)'))
    .toBeVisible();
});
