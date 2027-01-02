import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetDashboardRead } from '../data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { AXE_TAGS } from '../dialogs/dialog-axe';
import Dashboard from './Dashboard.svelte';

// #1215: a Conflicts quick filter lists only the pull requests whose
// `mergeStatus` is `conflicting`, so they can be fixed in one pass. The page
// holds no rule of its own: it reads the field the rows already show. The real
// Dashboard is mounted over a stand-in server that keeps the filters it is
// sent. Moved whole from tests/conflicts-filter.spec.ts (#5931): a reload is an
// unmount and a new mount, with the cookie and the server's copy kept.

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
// The server's copy of the person's filters: what the page last sent.
let saved: { pr?: { merge?: string } } = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The filters are kept in a cookie that the next test would read too.
function forgetState() {
  sessionStorage.clear();
  localStorage.removeItem('forge-board-state');
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    ...overrides,
  };
}

const MIXED = [
  makePR(1, { title: 'Conflicts with main', mergeStatus: 'conflicting' }),
  // On the other forge, so the forge pills have a real choice to offer.
  makePR(2, { title: 'Merges cleanly', forge: 'forgejo' }),
  makePR(3, { title: 'Status not known yet', mergeStatus: 'unknown' }),
  makePR(4, {
    title: 'A draft that conflicts',
    draft: true,
    mergeStatus: 'conflicting',
  }),
];

const NONE_CONFLICTING = [makePR(2), makePR(3, { mergeStatus: 'unknown' })];

const answerWith = (pullRequests: unknown[]) =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: ['github', 'forgejo'].map((forge) => ({
      forge,
      reachable: true,
      repoCount: 1,
      capabilities: { ...table.forges[forge] },
    })),
    repos: [],
    pullRequests,
    issues: [],
    hiddenDrafts: 0,
  });

let close = async () => {};

beforeEach(async () => {
  forgetState();
  saved = {};
  teachShippedForges();
  // No live stream: the page draws what the read answered.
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
      if (init?.method !== 'PUT') return Promise.resolve(json(saved));
      saved = JSON.parse(String(init.body));
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 900);
});

afterEach(async () => {
  await close();
  forgetState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  const missed = unstubbed;
  unstubbed = [];
  expect(missed, 'requests with no stubbed answer').toEqual([]);
});

const rows = () => document.querySelectorAll('#pr-rows > .row').length;
const rowsText = () => document.querySelector('#pr-rows')?.textContent ?? '';
const pill = (id: string) =>
  document.querySelector(
    `.filter-bar .quick-pills[data-group="merge"] [data-pill="${id}"]`,
  ) as HTMLButtonElement;
const checked = (id: string) => pill(id)?.getAttribute('aria-checked');
const click = (id: string) => userEvent.click(pill(id));

// A page load: the pulls page over what the server answers now. A second call
// is a reload, which keeps the cookie and the server's copy of the filters.
async function load(pullRequests: unknown[], listed: number) {
  await close();
  sessionStorage.clear();
  resetDashboardRead();
  answer = answerWith(pullRequests);
  const target = document.body.appendChild(document.createElement('main'));
  const view = await render(Dashboard, { target, props: { view: 'pulls' } });
  close = async () => {
    close = async () => {};
    await view.unmount();
    target.remove();
  };
  await expect.poll(() => pill('conflicting')).not.toBeNull();
  await expect.poll(rows).toBe(listed);
}

test('lists only the conflicting pull requests, a draft that conflicts included, with no axe-core violations', async () => {
  await load(MIXED, 4);

  await click('conflicting');

  await expect.poll(() => checked('conflicting')).toBe('true');
  expect(checked('all')).toBe('false');
  expect(
    document.querySelectorAll(
      '.filter-bar .quick-pills[data-group="merge"] [aria-checked="true"]',
    ),
  ).toHaveLength(1);
  await expect.poll(rows).toBe(2);
  expect(rowsText()).toContain('Conflicts with main');
  expect(rowsText()).toContain('A draft that conflicts');
  expect(rowsText()).not.toContain('Merges cleanly');
  expect(rowsText()).not.toContain('Status not known yet');

  const results = await axe.run(document.querySelector('main') as Element, {
    runOnly: { type: 'tag', values: AXE_TAGS },
  });
  expect(results.violations).toEqual([]);
});

test('choosing a pill, then All in its group, clears it', async () => {
  await load(MIXED, 4);
  await click('conflicting');
  await expect.poll(() => checked('conflicting')).toBe('true');
  await click('all');
  await expect.poll(() => checked('conflicting')).toBe('false');
  await expect.poll(rows).toBe(4);
});

test('it survives a reload like the other quick filters', async () => {
  await load(MIXED, 4);
  await click('conflicting');
  await expect.poll(() => saved.pr?.merge).toBe('conflicting');

  await load(MIXED, 2);

  await expect.poll(() => checked('conflicting')).toBe('true');
});

test('when the conflicts clear while the pill is active, the pill stays and the list says nothing matches', async () => {
  await load(MIXED, 4);
  await click('conflicting');
  await expect.poll(rows).toBe(2);
  await expect.poll(() => saved.pr?.merge).toBe('conflicting');

  // Nothing conflicts any more. The pill isn't offered to pick, but the
  // active one stays (#1427), so it can be seen and cleared.
  await load(NONE_CONFLICTING, 0);

  await expect.element(pill('conflicting')).toBeVisible();
  await expect.poll(() => checked('conflicting')).toBe('true');
  await expect
    .element(document.querySelector('#pr-no-results') as HTMLElement)
    .toBeVisible();
  await click('all');
  await expect.poll(rows).toBe(2);
});

test('a pill nothing matches is drawn disabled (#6171)', async () => {
  await load(NONE_CONFLICTING, 2);

  await expect.poll(() => pill('conflicting').dataset.noMatch).toBe('true');
  await expect.element(pill('all')).toBeEnabled();
});
