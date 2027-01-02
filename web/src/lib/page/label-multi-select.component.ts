import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The Label filter takes several labels at once and shows what carries any of
// them: ticking, clearing, what is saved and read back, what the other
// filters offer around it, and the polite announcement of a change (#2085).
// The real Dashboard is mounted over a stand-in answer from
// /api/v1/dashboard, with the app's styles. Moved from
// tests/label-multi-select.spec.ts (#5931). What needs the real page stays in
// e2e: the open group inside the window at four widths, the Filters sheet on
// a phone, axe in both schemes, and a pick surviving a real reload.

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
// The bodies the page sent to save its filters, oldest first.
let saved: { shared?: { label?: string } }[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The filters are kept in a cookie that the next test would read too.
function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

beforeEach(() => {
  clearState();
  saved = [];
  unstubbed = [];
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
    const method = init?.method ?? 'GET';
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    // A click on a row's title opens its details, which this file isn't about.
    if (path === '/api/v1/pull-requests/details')
      return Promise.resolve(json({ error: 'stand-in' }, 404));
    if (path === '/api/v1/settings/filter-state') {
      if (method === 'PUT') saved.push(JSON.parse(String(init?.body)));
      return Promise.resolve(json({}));
    }
    unstubbed.push(`${method} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  clearState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const stamp = new Date().toISOString();

function pr(number: number, author: string, ...labels: string[]) {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author,
    draft: false,
    ci: 'success',
    labels: labels.map((name) => ({ name, color: 'ededed' })),
    createdAt: stamp,
    updatedAt: stamp,
    mergeStatus: 'mergeable',
  };
}

// 1 alice bug, 2 bob security, 3 alice docs, 4 bob bug and docs.
const PRS = [
  pr(1, 'alice', 'bug'),
  pr(2, 'bob', 'security'),
  pr(3, 'alice', 'docs'),
  pr(4, 'bob', 'bug', 'docs'),
];

function issue(number: number, ...labels: string[]) {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'ryan',
    labels: labels.map((name) => ({ name, color: 'ededed' })),
    createdAt: stamp,
    updatedAt: stamp,
    milestone: null,
  };
}
const ISSUES = [issue(1, 'bug'), issue(2, 'question'), issue(3, 'enhancement')];

const prRows = () => document.querySelectorAll('#pr-rows > .row');
const issueRows = () => document.querySelectorAll('#issue-rows > .row');
const rowTexts = () => [...prRows()].map((r) => r.textContent ?? '');
const q = <T extends HTMLElement>(selector: string) =>
  document.querySelector(selector) as T;

const labelButton = () => q<HTMLButtonElement>('#shared-label-filter-button');
const labelPanel = () => q('#shared-label-filter-panel');

async function mountWith(
  view: 'pulls' | 'issues',
  prs: object[] = PRS,
): Promise<void> {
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
    pullRequests: prs,
    issues: ISSUES,
    openIssueCount: ISSUES.length,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  await render(Dashboard, { view });
  // The first read has landed once the board draws a row; a saved pick may
  // leave fewer than the answer holds.
  await expect
    .poll(() => (view === 'pulls' ? prRows() : issueRows()).length, {
      timeout: 5000,
    })
    .toBeGreaterThan(0);
  await expect.element(labelButton()).toBeVisible();
}

async function togglePanel(key: 'label' | 'repo' | 'author', open: boolean) {
  const button = q<HTMLButtonElement>(`#shared-${key}-filter-button`);
  if ((button.getAttribute('aria-expanded') === 'true') !== open)
    await page.elementLocator(button).click();
}

// Ticks (or, when already ticked, unticks) each label by name, the way a
// person does: open the group, click the box, close the group.
async function toggleLabels(...names: string[]) {
  await togglePanel('label', true);
  for (const name of names)
    await page
      .elementLocator(labelPanel())
      .getByRole('checkbox', { name, exact: true })
      .click();
  await togglePanel('label', false);
}

async function clearLabels() {
  await togglePanel('label', true);
  await page
    .elementLocator(labelPanel())
    .getByRole('button', { name: 'Clear labels' })
    .click();
  await togglePanel('label', false);
}

// The saved values that are ticked, read from the markup.
const picked = (key: 'label' | 'repo' | 'author' = 'label') =>
  [
    ...document.querySelectorAll<HTMLInputElement>(
      `#shared-${key}-filter-panel input:checked`,
    ),
  ].map((box) => box.value);

const offered = (key: 'author') =>
  [
    ...document.querySelectorAll(
      `#shared-${key}-filter-panel .label-filter-option .pick-name`,
    ),
  ].map((n) => n.textContent);

async function pickOnly(key: 'author', value: string) {
  await togglePanel(key, true);
  const clear = q<HTMLButtonElement>(
    `#shared-${key}-filter-panel .label-filter-clear`,
  );
  if (!clear.disabled) await page.elementLocator(clear).click();
  await page
    .elementLocator(q(`#shared-${key}-filter-panel input[value="${value}"]`))
    .click();
  await togglePanel(key, false);
}

// A pick as an earlier visit left it, before the page reads it.
function seedCookie(label: string) {
  // biome-ignore lint/suspicious/noDocumentCookie: seeding a saved pick
  document.cookie = `forge-board-filters=${encodeURIComponent(
    JSON.stringify({ shared: { label } }),
  )}; path=/`;
}

test('ticking two labels lists the pull requests with either, and the button counts them', async () => {
  await mountWith('pulls');
  expect(prRows()).toHaveLength(4);
  expect(labelButton().textContent?.trim()).toBe('All labels');

  await toggleLabels('bug', 'security');

  await expect.poll(() => prRows().length).toBe(3);
  const texts = rowTexts();
  expect(texts[0]).toContain('Pull request 1');
  expect(texts[1]).toContain('Pull request 2');
  expect(texts[2]).toContain('Pull request 4');
  expect(labelButton().textContent?.trim()).toBe('2 labels');
  expect(picked()).toEqual(['bug', 'security']);
});

test('one label shows its name and filters as before', async () => {
  await mountWith('pulls');
  await toggleLabels('docs');

  await expect.poll(() => prRows().length).toBe(2);
  expect(labelButton().textContent?.trim()).toBe('docs');
});

test('unticking down to none shows everything again', async () => {
  await mountWith('pulls');
  await toggleLabels('bug', 'security');
  await toggleLabels('bug', 'security');

  await expect.poll(() => prRows().length).toBe(4);
  expect(labelButton().textContent?.trim()).toBe('All labels');
});

test('Clear labels empties the pick', async () => {
  await mountWith('pulls');
  await toggleLabels('bug', 'docs');
  await expect.poll(() => prRows().length).toBe(3);

  await clearLabels();

  await expect.poll(() => prRows().length).toBe(4);
  expect(labelButton().textContent?.trim()).toBe('All labels');
});

test('clicking a label on a row leaves the pick alone', async () => {
  await mountWith('pulls');
  await toggleLabels('bug');
  await expect.poll(() => prRows().length).toBe(2);

  const chip = [
    ...prRows()[1].querySelectorAll<HTMLElement>('.label-chip'),
  ].find((c) => c.textContent?.includes('docs')) as HTMLElement;
  // Forced: the row's stretched title sits over the chip, as for a user.
  await page.elementLocator(chip).click({ force: true });

  expect(labelButton().textContent?.trim()).toBe('bug');
  expect(prRows()).toHaveLength(2);
});

test('the pick is saved as it always was: lowercase, in the one label field', async () => {
  await mountWith('pulls');
  const last = () => saved.at(-1)?.shared?.label;

  await toggleLabels('bug');
  await expect.poll(last).toBe('bug');

  await toggleLabels('security');
  await expect.poll(last).toBe('bug\nsecurity');
});

test('works on the Issues page too', async () => {
  await mountWith('issues');
  expect(issueRows()).toHaveLength(3);

  await toggleLabels('bug', 'question');

  await expect.poll(() => issueRows().length).toBe(2);
  expect(labelButton().textContent?.trim()).toBe('2 labels');
});

test('a mixed-case label is ticked as written and matches in lowercase', async () => {
  await mountWith('pulls', [pr(1, 'alice', 'Kind/Bug'), pr(2, 'bob', 'docs')]);
  await toggleLabels('Kind/Bug');

  await expect.poll(() => prRows().length).toBe(1);
  expect(labelButton().textContent?.trim()).toBe('Kind/Bug');
  expect(picked()).toEqual(['kind/bug']);
});

test('a label with a line break in its name stays one choice and matches', async () => {
  await mountWith('pulls', [pr(1, 'alice', 'odd\nname'), pr(2, 'bob', 'docs')]);
  await toggleLabels('odd name');

  await expect.poll(() => prRows().length).toBe(1);
  expect(picked()).toEqual(['odd name']);
});

test('a single label saved before the list existed is a one-item selection', async () => {
  seedCookie('bug');
  await mountWith('pulls');

  await expect.poll(() => prRows().length).toBe(2);
  expect(labelButton().textContent?.trim()).toBe('bug');
  expect(picked()).toEqual(['bug']);
});

test('several saved labels come back ticked', async () => {
  seedCookie('bug\ndocs');
  await mountWith('pulls');

  await expect.poll(() => prRows().length).toBe(3);
  expect(labelButton().textContent?.trim()).toBe('2 labels');
  expect(picked()).toEqual(['bug', 'docs']);
});

test('offers only the labels on the pull requests the other filters leave', async () => {
  await mountWith('pulls');
  await pickOnly('author', 'github:alice');

  await togglePanel('label', true);
  expect(
    [...labelPanel().querySelectorAll('.label-filter-option')].map((o) =>
      o.textContent?.trim(),
    ),
  ).toEqual(['bug', 'docs']);
});

test('the other filters offer only what the ticked labels leave', async () => {
  await mountWith('pulls');
  await toggleLabels('security', 'docs');

  // bob wrote the security one and the bug+docs one, alice the docs one.
  await expect.poll(() => offered('author')).toEqual(['alice', 'bob']);
  await clearLabels();
  await toggleLabels('security');
  await expect.poll(() => offered('author')).toEqual(['bob']);
});

test('a ticked label that a later filter leaves nothing for is cleared, the others stay', async () => {
  await mountWith('pulls');
  await toggleLabels('bug', 'security');
  await expect.poll(() => prRows().length).toBe(3);

  await pickOnly('author', 'github:alice');

  // security is bob's: alice has none, so it can no longer be ticked.
  await expect.poll(() => labelButton().textContent?.trim()).toBe('bug');
  await expect.poll(() => prRows().length).toBe(1);
  expect(picked()).toEqual(['bug']);
});

test('a saved label this page does not offer is said out loud, not silently kept', async () => {
  seedCookie('bug\nretired');
  await mountWith('pulls');

  expect(labelButton().textContent?.trim()).toBe('bug');
  await expect
    .poll(() => q('#held-picks')?.textContent)
    .toContain('Saved label "retired" is not on this page.');
});

test('a change is announced politely once, with the count', async () => {
  await mountWith('pulls');
  const live = q('#shared-label-filter [role="status"]');
  expect(live.getAttribute('aria-live')).toBe('polite');

  await toggleLabels('bug');
  await expect.poll(() => live.textContent?.trim()).toBe('2 pull requests');

  await toggleLabels('security');
  await expect.poll(() => live.textContent?.trim()).toBe('3 pull requests');
});
