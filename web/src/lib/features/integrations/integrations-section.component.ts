import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import IntegrationsSection from './IntegrationsSection.svelte';

// The Integrations section reads its own API tokens and says
// what happened beside the card it happened in (#6997).
const realFetch = window.fetch;

afterEach(() => {
  window.fetch = realFetch;
  vi.restoreAllMocks();
});

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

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
    .element(page.getByText('could not load api tokens (500)'))
    .toBeVisible();
});

// A dummy value, not shaped like a real token.
const DUMMY = 'dummy-token-value';

const generateDummyToken = async () => {
  window.fetch = ((_: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? json({ token: DUMMY, label: 'ci' }, 201)
      : json([])) as unknown as typeof fetch;
  await render(IntegrationsSection);
  await userEvent.fill(page.getByLabelText('Label for the new token'), 'ci');
  await userEvent.click(page.getByRole('button', { name: 'Generate' }));
};

const command = (token: string) =>
  `claude mcp add -s user --transport http forge-dashboard ${window.location.origin}/api/v1/mcp --header "Authorization: Bearer ${token}"`;

const copyCommand = () =>
  page.getByRole('button', { name: 'Copy command with token' });

test('the new token box copies the Claude Code command with the token', async () => {
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await generateDummyToken();
  await expect
    .element(page.getByText('stay in your shell history', { exact: false }))
    .toBeVisible();

  await userEvent.click(copyCommand());

  expect(write).toHaveBeenCalledWith(command(DUMMY));
  await expect.element(page.getByText('Copied command.')).toBeVisible();
  // The permanent example keeps its placeholder, and nothing stores the token.
  await expect.element(page.getByText(command('<token>'))).toBeVisible();
  expect(JSON.stringify([localStorage, sessionStorage])).not.toContain(DUMMY);
});

test('a refused clipboard says how to build the command by hand', async () => {
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('no'));
  await generateDummyToken();

  await userEvent.click(copyCommand());

  await expect
    .element(
      page.getByText(
        'Could not copy — copy the token and add it to the command below by hand.',
      ),
    )
    .toBeVisible();
});

test('there is no command to copy before a token is generated', async () => {
  window.fetch = (() => json([])) as unknown as typeof fetch;
  await render(IntegrationsSection);
  await expect.element(page.getByText('No API tokens yet.')).toBeVisible();
  await expect.element(copyCommand()).not.toBeInTheDocument();
});

test('the token list holds a placeholder, not "none yet", while read', async () => {
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
  await render(IntegrationsSection);
  const card = document.getElementById('api-tokens') as HTMLElement;
  expect(card.getAttribute('aria-busy')).toBe('true');
  expect(card.querySelector('[data-testid="list-skeleton"]')).toBeTruthy();
  await expect.element(page.getByText('No API tokens yet.')).not.toBeVisible();
  await expect
    .element(page.getByText('Loading API tokens…'))
    .toBeInTheDocument();
});

test('a list that cannot be read drops its placeholder', async () => {
  window.fetch = (() => json({}, 500)) as unknown as typeof fetch;
  await render(IntegrationsSection);
  await expect
    .element(page.getByText('could not load api tokens (500)'))
    .toBeVisible();
  const card = document.getElementById('api-tokens') as HTMLElement;
  expect(card.getAttribute('aria-busy')).toBeNull();
  expect(card.querySelector('[data-testid="list-skeleton"]')).toBeNull();
  await expect.element(page.getByText('No API tokens yet.')).not.toBeVisible();
});
