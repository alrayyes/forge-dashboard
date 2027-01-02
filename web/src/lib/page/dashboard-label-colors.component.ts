import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// A label chip draws its forge colour as a dot and keeps one ink whatever the
// colour. The real Dashboard is mounted over a stand-in answer from
// /api/v1/dashboard, with the app's styles. Moved from
// tests/dashboard.spec.ts, "label colors" (#5931).

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  sessionStorage.clear();
  localStorage.clear();
  teachShippedForges();
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/pull-requests/details')
      return Promise.resolve(json({}));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  localStorage.clear();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const stamp = new Date().toISOString();

const issue = (number: number, title: string, name: string, color: string) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title,
  url: `https://example.com/${number}`,
  author: 'claude',
  labels: [{ name, color }],
  createdAt: stamp,
  updatedAt: stamp,
});

const chip = (text: string) =>
  [...document.querySelectorAll('#issue-rows .label-chip')].find((el) =>
    el.textContent?.includes(text),
  ) as HTMLElement;

test('a label chip renders with its real background color and a contrasting text color', async () => {
  answer = {
    generatedAt: stamp,
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    repos: [],
    pullRequests: [],
    issues: [
      issue(1, 'A dark-label issue', 'kind/bug', '5319e7'),
      issue(2, 'A light-label issue', 'kind/docs', 'fef2c0'),
    ],
    openIssueCount: 2,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'issues' });
  await expect
    .poll(() => document.querySelectorAll('#issue-rows > .row').length, {
      timeout: 5000,
    })
    .toBe(2);

  const dark = chip('kind/bug');
  const light = chip('kind/docs');
  await expect.element(page.elementLocator(dark)).toBeVisible();
  await expect.element(page.elementLocator(light)).toBeVisible();

  // The chip itself stays unpainted; the colour is a dot drawn on ::before.
  expect(getComputedStyle(dark).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(getComputedStyle(dark, '::before').backgroundColor).toBe(
    'rgb(83, 25, 231)',
  );
  expect(getComputedStyle(light, '::before').backgroundColor).toBe(
    'rgb(254, 242, 192)',
  );
  // The same ink whatever the forge's colour.
  expect(getComputedStyle(light).color).toBe(getComputedStyle(dark).color);
});
