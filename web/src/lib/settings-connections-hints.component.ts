import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Settings from '../routes/(app)/settings/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import FIXTURE from './settings-page.fixture.json';

// The Connections card's token fields and hints, and the Webhooks anchors.
// Moved from tests/settings.spec.ts (#5931): none of these needs a server.

const realFetch = window.fetch;
const json = (body: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  );

let overrides: Record<string, unknown> = {};
let refuse: { status: number; body: object } | null = null;
let unstubbed: string[] = [];

function stub(input: RequestInfo | URL, init?: RequestInit) {
  const path = new URL(String(input), window.location.origin).pathname;
  const method = init?.method ?? 'GET';
  if (path === '/api/v1/settings' && method === 'PUT')
    return refuse ? json(refuse.body, refuse.status) : json(overrides);
  if (path === '/api/v1/settings' && method === 'GET') return json(overrides);
  if (path === '/api/v1/tokens') return json([]);
  const answers = FIXTURE.answers as Record<string, unknown>;
  if (method === 'GET' && path in answers) return json(answers[path]);
  unstubbed.push(`${method} ${path}`);
  return json({ error: 'not stubbed' }, 404);
}

async function open(group = 'connections', settings: object = {}) {
  overrides = { ...FIXTURE.answers['/api/v1/settings'], ...settings };
  window.fetch = stub as typeof fetch;
  history.replaceState(history.state, '', `#${group}`);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  const screen = await render(Settings);
  await expect
    .poll(() => document.querySelector<HTMLInputElement>('#forgejo-url')?.value)
    .toBe(overrides['forgejoUrl' as never] ?? '');
  return screen;
}

afterEach(() => {
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
  refuse = null;
  window.fetch = realFetch;
  resetDashboardRead();
  history.replaceState(history.state, '', window.location.pathname);
});

const el = <T extends HTMLElement>(selector: string) => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`nothing matches ${selector}`);
  return found;
};
const text = (selector: string) => el(selector).textContent ?? '';

test('the show/hide toggle reveals and re-masks a token field', async () => {
  await open();
  await userEvent.fill(el('#github-token'), 'ghp_e2e-visibility-check');
  expect(el('#github-token').getAttribute('type')).toBe('password');

  const toggle = el('.token-toggle[data-target="github-token"]');
  await userEvent.click(toggle);
  expect(el('#github-token').getAttribute('type')).toBe('text');
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  expect(toggle.textContent?.trim()).toBe('Hide');

  await userEvent.click(toggle);
  expect(el('#github-token').getAttribute('type')).toBe('password');
  expect(toggle.getAttribute('aria-pressed')).toBe('false');
  expect(toggle.textContent?.trim()).toBe('Show');
});

test('a save the dashboard could not apply says so, keeps the typed token and can be retried', async () => {
  const sentence =
    'settings saved, but the dashboard could not apply them yet; it keeps whatever connection it had';
  await open();
  refuse = { status: 500, body: { error: sentence } };
  await userEvent.fill(el('#github-token'), 'ghp_e2e-test-token');
  await userEvent.click(el('#save-connections-button'));

  await expect.poll(() => text('#connections-status').trim()).toBe(sentence);
  expect(text('#connections-status')).not.toContain('Saved.');
  expect(el<HTMLInputElement>('#github-token').value).toBe(
    'ghp_e2e-test-token',
  );
  expect(el<HTMLButtonElement>('#save-connections-button').disabled).toBe(
    false,
  );
});

test('the Forgejo token-settings link tracks the instance URL field and is inert when it is empty', async () => {
  await open('connections', { forgejoUrl: '', forgejoUsername: '' });
  expect(el('#forgejo-token-link').hasAttribute('href')).toBe(false);

  await userEvent.fill(
    page.getByRole('textbox', { name: 'Instance URL' }),
    'git.example.com',
  );
  await expect
    .poll(() => el('#forgejo-token-link').getAttribute('href'))
    .toBe('https://git.example.com/user/settings/applications');
});

test('the GitHub App installation ID field is disabled and hidden, with no hint, when no App is configured (#620)', async () => {
  await open();
  const input = el<HTMLInputElement>('#github-app-installation-id');
  expect(input.disabled).toBe(true);
  await expect.element(input).not.toBeVisible();
  expect(el('#github-app-installation-id-hint').textContent).toBe('');
});

test("a configured GitHub App is called yours while its name isn't known (#5345)", async () => {
  await open('connections', { githubAppConfigured: true });
  await expect
    .poll(() => text('#github-app-installation-id-hint'))
    .toContain("Uses your GitHub App's own independent rate-limit pool");
});

test('the installation ID hint points at the full permission list (#5680)', async () => {
  await open('connections', { githubAppConfigured: true });
  const hint = el('#github-app-installation-id-hint');
  await expect
    .poll(() => hint.textContent)
    .toMatch(/permissions listed on the GitHub App permissions page/i);
  expect(hint.textContent).not.toContain('To create webhooks');
  expect(hint.querySelector('a')?.getAttribute('href')).toBe(
    'https://github.com/alrayyes/forge-dashboard/blob/main/docs/set-the-github-app-permissions.md',
  );
});

test('the GitHub fine-grained permissions are a real list, not one run-on line', async () => {
  await open();
  const items = [...document.querySelectorAll('#github-token-hint ul li')];
  expect(items).toHaveLength(7);
  expect(items[0].textContent).toContain('Metadata');
  expect(items[5].textContent).toContain('Webhooks');
  expect(items[6].textContent).toContain('Dependabot alerts');
});

test('the Forgejo permission list includes read:user, easy to leave out and silently break repo discovery', async () => {
  await open();
  expect(text('#forgejo-token-hint')).toContain('read:user');
});

test('the token hints name the issue write permission that closing and commenting need', async () => {
  await open();
  expect(text('#forgejo-token-hint')).toContain('write:issue');
  expect(text('#github-token-hint')).toContain('Issues — Read and write');
});

test('there is no Webhooks card, and the old anchors open Integrations (#4801)', async () => {
  for (const hash of ['integrations', 'webhooks', 'webhook-howto']) {
    const screen = await open(hash);
    await expect
      .element(
        page.getByRole('heading', { level: 2, name: 'Passkeys', exact: true }),
      )
      .toBeVisible();
    expect(
      page
        .getByRole('heading', { level: 2, name: 'Webhooks', exact: true })
        .elements(),
    ).toHaveLength(0);
    for (const id of ['webhooks', 'webhook-url-github', 'webhook-secret'])
      expect(document.getElementById(id)).toBeNull();
    await screen.unmount();
  }
});
