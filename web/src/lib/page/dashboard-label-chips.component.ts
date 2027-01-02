import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// A label chip is plain text, the Label select offers the labels on screen,
// and a label with no chip on screen can still be cleared from the select.
// The real Dashboard is mounted over a stand-in answer from
// /api/v1/dashboard, with the app's styles. Moved from tests/dashboard.spec.ts,
// "label click-to-filter" (#5931). The test that picks a label on the issues
// page and reads the pull requests page stays in e2e: it needs a second page.

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function forgetState() {
  sessionStorage.clear();
  localStorage.clear();
  // The filters are kept in a cookie, so a pick made in one test would still
  // be on in the next.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

beforeEach(() => {
  forgetState();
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
    if (
      path === '/api/v1/pull-requests/details' ||
      path === '/api/v1/issues/details'
    )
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
  forgetState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const stamp = new Date().toISOString();

const issue = (
  number: number,
  title: string,
  labels: { name: string; color: string }[],
) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title,
  url: `https://example.com/${number}`,
  author: 'claude',
  labels,
  createdAt: stamp,
  updatedAt: stamp,
});

async function mount(issues: object[]) {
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
    issues,
    openIssueCount: issues.length,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'issues' });
  await expect.poll(rows, { timeout: 5000 }).toBe(issues.length);
}

const BUG = { name: 'kind/bug', color: 'd73a4a' };
const FEATURE = { name: 'kind/feature', color: 'a2eeef' };
const mountTwo = () =>
  mount([
    issue(1, 'A bug report', [BUG]),
    issue(2, 'A feature request', [FEATURE]),
  ]);

const rowEls = () =>
  [...document.querySelectorAll('#issue-rows > .row')] as HTMLElement[];
const rows = () => rowEls().length;
const q = <T extends HTMLElement>(selector: string) =>
  document.querySelector(selector) as T;
const chip = (rowTitle: string, text: string) =>
  [
    ...(rowEls()
      .find((row) => row.textContent?.includes(rowTitle))
      ?.querySelectorAll('.label-chip') ?? []),
  ].find((el) => el.textContent?.includes(text)) as HTMLElement;
const labelButton = () => q<HTMLButtonElement>('#shared-label-filter-button');
const panel = '#shared-label-filter-panel';
const picked = () =>
  [...document.querySelectorAll(`${panel} input:checked`)].map(
    (i) => (i as HTMLInputElement).value,
  );

// Opens the filter the way a person does, ticks each label, closes it.
async function toggleLabels(...names: string[]) {
  await page.elementLocator(labelButton()).click();
  for (const name of names)
    await page
      .elementLocator(
        [...document.querySelectorAll(`${panel} .label-filter-option`)]
          .find((o) => o.textContent?.trim() === name)
          ?.querySelector('input') as HTMLElement,
      )
      .click();
  await page.elementLocator(labelButton()).click();
}

async function clearLabels() {
  await page.elementLocator(labelButton()).click();
  await page.elementLocator(q(`${panel} .label-filter-clear`)).click();
  await page.elementLocator(labelButton()).click();
}

test('a label chip is plain text: clicking it changes no filter, and axe finds nothing', async () => {
  await mountTwo();
  const results = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(results.violations.map((v) => v.id)).toEqual([]);

  const bugChip = chip('A bug report', 'kind/bug');
  await expect.element(bugChip).toBeVisible();
  expect(bugChip.tagName).toBe('SPAN');
  expect(getComputedStyle(bugChip).cursor).toBe('auto');
  expect(page.getByRole('button', { name: /kind\/bug/ }).elements()).toEqual(
    [],
  );

  const url = window.location.href;
  // Forced: the row's stretched title sits over the chip, as for a user.
  await page.elementLocator(bugChip).click({ force: true });

  expect(rows()).toBe(2);
  expect(labelButton().textContent?.trim()).toBe('All labels');
  expect(bugChip.classList.contains('active')).toBe(false);
  expect(window.location.href).toBe(url);
});

test('the label select lists labels actually on screen, and picking one filters and leaves the matching chip as it was', async () => {
  await mountTwo();
  expect(
    document.querySelectorAll(`${panel} .label-filter-option`).length,
  ).toBe(2); // The two on screen.

  await toggleLabels('kind/bug');
  await expect.poll(rows).toBe(1);
  expect(rowEls()[0].textContent).toContain('A bug report');
  const bugChip = chip('A bug report', 'kind/bug');
  await expect.element(bugChip).toBeVisible();
  // The chip keeps its outlined look: no solid accent fill (#6949).
  expect(bugChip.classList.contains('active')).toBe(false);
  expect(getComputedStyle(bugChip).backgroundColor).toBe('rgba(0, 0, 0, 0)');

  await clearLabels();
  await expect.poll(rows).toBe(2);
});

test('a label beyond the chips shown on an item is still clearable via the select, even with no chip on screen to click', async () => {
  // Real bug this guards against: a row only ever renders the first few
  // chips of an item. Filtering to a label that isn't among an item's
  // first three never renders a chip for it at all; before the select
  // existed, there was nothing left to click to undo the filter.
  await mount([
    issue(1, 'Many labels', [
      { name: 'a', color: 'd73a4a' },
      { name: 'b', color: 'a2eeef' },
      { name: 'c', color: '7057ff' },
      { name: 'kind/buried', color: '008672' },
    ]),
    // A second row, so the filter bar is drawn (#3670).
    issue(2, 'Another issue', [{ name: 'a', color: 'd73a4a' }]),
  ]);

  await toggleLabels('kind/buried');
  await expect.poll(rows).toBe(1);
  // Only the first few labels render a chip: the filtered-on one
  // genuinely has no chip anywhere on screen right now.
  expect(
    [...document.querySelectorAll('#issue-rows .label-chip')].filter((el) =>
      el.textContent?.includes('kind/buried'),
    ),
  ).toEqual([]);

  // Still clearable, with no chip to click.
  await clearLabels();
  await expect.poll(rows).toBe(2);
  expect(picked()).toEqual([]);
});
