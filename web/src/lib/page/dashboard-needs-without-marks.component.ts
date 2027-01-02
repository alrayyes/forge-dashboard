import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import Dashboard from './Dashboard.svelte';

// The Needs you choice reads a forge's notifications to mark rows. With no
// connected forge that can mark one it is not offered, and a saved pick of it
// neither filters the list nor is forgotten (#8956).

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;
let answer: unknown = {};
let readState = 'off';

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json' },
  });

const cookie = () =>
  decodeURIComponent(
    document.cookie.match(/(?:^|; )forge-board-filters=([^;]*)/)?.[1] ?? '',
  );

function forgetState() {
  sessionStorage.clear();
  localStorage.clear();
  document.cookie = 'forge-board-filters=; max-age=0; path=/';
}

beforeEach(() => {
  forgetState();
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/forge-notifications')
      return Promise.resolve(json({ forgejo: readState, notifications: [] }));
    return Promise.resolve(json({}));
  }) as typeof fetch;
});

afterEach(() => {
  forgetState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
});

const stamp = new Date().toISOString();

async function mountPulls(forges: string[]) {
  const connectedForges = forges.map((forge) => ({
    forge,
    capabilities: { ...table.forges[forge] },
  }));
  answer = {
    generatedAt: stamp,
    connectedForges,
    forges: connectedForges.map((f) => ({
      ...f,
      reachable: true,
      repoCount: 1,
    })),
    repos: [],
    pullRequests: [
      {
        forge: forges[0],
        repo: 'a/b',
        number: 1,
        title: 'A PR',
        url: 'https://example.com/1',
        author: 'claude',
        ci: 'success',
        labels: [],
        createdAt: stamp,
        updatedAt: stamp,
      },
    ],
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
  await expect
    .poll(() => document.querySelector('#result-count')?.textContent, {
      timeout: 5000,
    })
    .toContain('pull request');
}

const needsGroups = () => [
  ...document.querySelectorAll<HTMLElement>('.needs-group'),
];
const rows = () => document.querySelectorAll('#pr-rows > .row').length;
const savePick = () => {
  const state = { shared: { needs: 'you' }, pr: {}, issue: {}, view: {} };
  document.cookie = `forge-board-filters=${encodeURIComponent(JSON.stringify({ ...state, rev: 1 }))}; path=/`;
};

test('Needs you is not offered with only GitHub connected', async () => {
  await mountPulls(['github']);

  await expect
    .poll(() => needsGroups().map((g) => g.hidden))
    .toEqual([true, true]);
});

test('a saved Needs you does not filter the list with only GitHub, and is kept', async () => {
  savePick();
  await mountPulls(['github']);

  await expect.poll(rows).toBe(1);
  await expect
    .poll(() => document.body.textContent)
    .toContain('Saved filter "Needs you" is not on this page.');
  expect(cookie()).toContain('"needs":"you"');
});

test('Needs you stays offered with Forgejo connected, and says it could not check', async () => {
  readState = 'unavailable';
  await mountPulls(['github', 'forgejo']);

  await expect
    .poll(() => needsGroups().map((g) => g.hidden))
    .toEqual([false, false]);
});
