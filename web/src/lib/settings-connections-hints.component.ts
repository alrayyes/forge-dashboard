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

test('the token field is gone, and the card says the linked account posts Dependabot commands', async () => {
  await open();
  expect(document.querySelector('#github-token')).toBeNull();
  expect(text('#connections')).toMatch(/signed-in\s+GitHub account/);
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
