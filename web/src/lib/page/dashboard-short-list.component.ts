import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// Every filter is drawn over a short list too, down to no rows (#6171). Only
// configuration hides one, and a dropdown with no entry to list (#8494). The
// real Dashboard over a stand-in answer.

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The pills are kept in a cookie that the next test would read too.
function clearCookies() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

beforeEach(() => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  sessionStorage.clear();
  localStorage.clear();
  clearCookies();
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
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state') {
      return Promise.resolve(json({}));
    }
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  clearCookies();
  localStorage.clear();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const stamp = new Date().toISOString();

// A stand-in for the two answers the server gives each pull request
// (readyToMerge, needsReview; internal/dashboard): the page only reads them,
// so the fixture states them from the raw fields (#807).
function pr(over: Record<string, unknown>) {
  const base = {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 1,
    title: 'x',
    url: 'https://example.com/1',
    author: 'ryan',
    draft: false,
    ci: 'success',
    mergeStatus: 'mergeable',
    labels: [],
    createdAt: stamp,
    updatedAt: stamp,
    ...over,
  } as Record<string, unknown> & {
    draft: boolean;
    ci: string;
    mergeStatus: string;
    review?: { decision: string; requestedReviewers: number };
  };
  const outstanding =
    base.review?.decision === 'review_required' ||
    (base.review?.decision === 'none' && base.review.requestedReviewers > 0);
  return {
    ...base,
    readyToMerge:
      base.mergeStatus === 'mergeable' && base.ci === 'success' && !base.draft,
    needsReview: !base.draft && Boolean(outstanding),
  };
}

const answerWith = (rows: unknown[]) => {
  answer = {
    generatedAt: stamp,
    forges: ['github', 'forgejo'].map((forge) => ({
      forge,
      reachable: true,
      repoCount: 1,
      capabilities: { ...table.forges[forge] },
    })),
    repos: [],
    pullRequests: rows,
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
};

const rows = () => document.querySelectorAll('#pr-rows > .row').length;
const bar = () => document.querySelector('.filter-bar') as HTMLElement;
const found = (selector: string) =>
  bar()?.querySelector<HTMLElement>(selector) ?? null;
const shown = (selector: string) => found(selector)?.checkVisibility() ?? false;
const picker = (name: string) => `[aria-label^="Filter by ${name}"]`;

async function open(made: unknown[], width = 1280) {
  answerWith(made);
  await page.viewport(width, 900);
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(() => bar()?.hidden, { timeout: 5000 }).toBe(false);
  await expect.poll(rows).toBe(made.length);
}

const ONE = [pr({ labels: [{ name: 'infra' }] })];

for (const width of [390, 1280]) {
  for (const [name, made] of [
    ['one row', ONE],
    ['no rows', []],
  ] as const) {
    test(`${name} keeps the bar, clean and unclipped at ${width}px`, async () => {
      await open([...made], width);

      expect(shown('#title-filter')).toBe(true);
      expect(shown(width < 760 ? '#filters-button' : '#pr-sort-select')).toBe(
        true,
      );
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      expect((await axe.run(bar())).violations).toEqual([]);
    });
  }
}

test('one row draws the sort, grouping and date filters', async () => {
  await open(ONE);

  for (const id of [
    'pr-sort-select',
    'shared-group-select',
    'created-filter',
    'updated-filter',
  ])
    expect(shown(`#${id}`), id).toBe(true);
  const forge = found(
    '#shared-group-select option[value="forge"]',
  ) as HTMLOptionElement;
  expect(forge.disabled).toBe(true);
  expect(forge.title).toBe('Only one forge in view');
});

test('a dropdown with one entry names it in place of All', async () => {
  await open(ONE);

  for (const [name, value] of [
    ['repo', 'alrayyes/app'],
    ['author', 'ryan'],
    ['label', 'infra'],
  ]) {
    expect(shown(picker(name)), name).toBe(true);
    expect(found(picker(name))?.textContent, name).toContain(value);
  }
});

test('a dropdown with nothing to list is not drawn', async () => {
  await open([]);

  for (const name of ['repo', 'author', 'label'])
    expect(shown(picker(name)), name).toBe(false);
});

test('the bar is not drawn while the list is unknown', async () => {
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(bar).toBeTruthy();

  expect(bar().hidden).toBe(true);
});
