import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  closedKindOf,
  compactClosed,
} from '#lib/data/closed-compact-fixture.js';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import Insights from './+page.svelte';

// Insights' filters answer for the tab being read (#8418): the Forge counts,
// and what the repo, author and label dropdowns list.

const realFetch = window.fetch;

const item = (
  forge: string,
  repo: string,
  author: string,
  label: string,
  number: number,
) => ({
  forge,
  repo,
  number,
  title: `Item ${number}`,
  url: `https://example.test/${number}`,
  author,
  labels: [{ name: label, color: 'ededed' }],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ci: 'success',
});

const closed = (repo: string, author: string, label: string) => ({
  ...item('github', repo, author, label, 90),
  authorAvatarUrl: '',
  closedAt: new Date().toISOString(),
  closeReason: 'completed',
});

// Issues: two on GitHub and one on Forgejo open, one more author closed.
// Pull requests: two on GitHub open, one more author closed.
function serve(held?: Promise<void>) {
  window.fetch = (async (input: RequestInfo | URL) => {
    const kind = closedKindOf(input);
    if (!kind) return new Response('{}', { status: 404 });
    await held;
    return compactClosed(input, [
      kind === 'issues'
        ? closed('acme/archive', 'ida', 'wontfix')
        : closed('acme/legacy', 'pia', 'chore'),
    ]);
  }) as typeof fetch;
}

async function open() {
  await page.viewport(1280, 900);
  history.replaceState(history.state, '', '#issues');
  answerDashboard();
  await render(Insights);
}

function answerDashboard() {
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    issues: [
      item('github', 'acme/tracker', 'iris', 'triage', 1),
      item('github', 'acme/tracker', 'iris', 'triage', 2),
      item('forgejo', 'acme/notes', 'ivan', 'question', 3),
    ],
    pullRequests: [
      item('github', 'acme/widgets', 'paul', 'bug', 4),
      item('github', 'acme/gadgets', 'petra', 'docs', 5),
    ],
    repos: [],
    firstRefreshDone: true,
  } as never);
}

const titleBox = () =>
  document.querySelector('#insights-title-filter') as HTMLInputElement;
const type = (value: string) => {
  titleBox().value = value;
  titleBox().dispatchEvent(new Event('input'));
  flushSync();
};
const clearFiltersButton = () =>
  document.querySelector('#clear-filters-button') as HTMLButtonElement;

beforeEach(() => {
  // The page saves as it unmounts, which is after the last test ended.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  teachShippedForges();
  serve();
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  history.replaceState(history.state, '', location.pathname + location.search);
});

const toTab = (name: string) => page.getByRole('tab', { name }).click();
const pill = (id: string) =>
  document.querySelector<HTMLElement>(
    `.filter-pill[data-forge-pill="${id}"]`,
  ) as HTMLElement;
const count = (id: string) =>
  pill(id)?.querySelector('.filter-pill-count')?.textContent?.trim();
const noMatch = (id: string) => pill(id).dataset.noMatch === 'true';

// What a dropdown lists, read from its checkboxes, open or not.
const listed = (key: 'repo' | 'author' | 'label') =>
  [
    ...document.querySelectorAll<HTMLInputElement>(
      `#shared-${key}-filter input[type="checkbox"]`,
    ),
  ]
    // A repo or an author is valued by its forge too.
    .map((box) => box.value.replace(/^\w+:/, ''))
    .sort();
const suggested = () =>
  [...document.querySelectorAll<HTMLOptionElement>('datalist option')].map(
    (o) => o.value,
  );
const picker = (name: string) =>
  page.getByRole('button', { name: new RegExp(`^Filter by ${name}`) });
const tick = async (name: 'repo' | 'author' | 'label', value: string) => {
  await picker(name).click();
  await userEvent.click(
    document.querySelector(
      `#shared-${name}-filter input[value$="${value}"]`,
    ) as HTMLElement,
  );
  await userEvent.keyboard('{Escape}');
};

test('each Forge pill counts the open items of the tab', async () => {
  await open();
  await expect.poll(() => count('github')).toBe('2');
  expect(count('forgejo')).toBe('1');
  expect(noMatch('forgejo')).toBe(false);

  await toTab('Pull requests');
  await expect.poll(() => count('forgejo')).toBe('0');
  expect(count('github')).toBe('2');
  expect(noMatch('forgejo')).toBe(true);
  expect(noMatch('github')).toBe(false);
});

test('a Forge count follows the other filters, not the Forge pick', async () => {
  await open();
  await expect.poll(() => count('github')).toBe('2');
  await userEvent.click(pill('forgejo'));
  await expect.poll(() => pill('forgejo').ariaChecked).toBe('true');
  expect(count('github')).toBe('2');

  await page.getByLabelText('Filter by title').fill('Item 1');
  await expect.poll(() => count('github')).toBe('1');
  expect(count('forgejo')).toBe('0');
  // The picked pill is never dimmed, so it can be taken off.
  expect(noMatch('forgejo')).toBe(false);
});

test('the dropdowns list what the tab has, open and closed', async () => {
  await open();
  await expect.poll(() => listed('author')).toEqual(['ida', 'iris', 'ivan']);
  expect(listed('repo')).toEqual([
    'acme/archive',
    'acme/notes',
    'acme/tracker',
  ]);
  expect(listed('label')).toEqual(['question', 'triage', 'wontfix']);

  await toTab('Pull requests');
  await expect.poll(() => listed('author')).toEqual(['paul', 'petra', 'pia']);
  expect(listed('label')).toEqual(['bug', 'chore', 'docs']);
});

test('a pick stays, listed and clearable, on a tab without it', async () => {
  await open();
  await expect.poll(() => listed('author')).toContain('iris');
  await tick('author', 'iris');

  await toTab('Pull requests');
  await expect.poll(() => listed('author')).toContain('iris');
  await expect.element(picker('author')).toHaveTextContent('iris (GitHub)');
  await toTab('Issues');
  await expect.element(picker('author')).toHaveTextContent('iris (GitHub)');

  await toTab('Pull requests');
  await tick('author', 'iris');
  await expect.poll(() => listed('author')).toEqual(['paul', 'petra', 'pia']);
});

// Thousands of closed titles froze the page when each became an option (#8701).
test('the title suggestions are the open titles only', async () => {
  await open();
  await expect.poll(() => listed('author')).toContain('ida');
  expect(suggested()).toEqual(['Item 1', 'Item 2', 'Item 3']);

  await toTab('Pull requests');
  await expect.poll(suggested).toEqual(['Item 4', 'Item 5']);
});

test('a title only a closed item has still filters by it', async () => {
  await open();
  await expect.poll(() => listed('author')).toContain('ida');
  await page.getByLabelText('Filter by title').fill('Item 90');
  // Nothing open matches, and the closed issue's author and repo stay offered.
  await expect.poll(() => listed('author')).toEqual(['ida']);
  expect(listed('repo')).toEqual(['acme/archive']);
});

// Filtering every row on every letter held the letters up (#8710).
test('the title box filters after a pause, and on Enter at once', async () => {
  await open();
  await expect.poll(() => listed('author')).toEqual(['ida', 'iris', 'ivan']);
  const box = document.querySelector(
    '#insights-title-filter',
  ) as HTMLInputElement;
  const type = (value: string) => {
    box.value = value;
    box.dispatchEvent(new Event('input'));
    flushSync();
  };
  vi.useFakeTimers();
  try {
    type('Item 3');
    expect(listed('author')).toEqual(['ida', 'iris', 'ivan']);
    vi.runAllTimers();
    flushSync();
    expect(listed('author')).toEqual(['ivan']);

    type('Item 1');
    box.dispatchEvent(new Event('change'));
    // No pause: only the task of their own that the choices follow the cards in.
    vi.advanceTimersByTime(0);
    flushSync();
    expect(listed('author')).toEqual(['iris']);

    type('');
    vi.advanceTimersByTime(0);
    expect(listed('author')).toEqual(['ida', 'iris', 'ivan']);
  } finally {
    vi.useRealTimers();
  }
});

// A reload inside the pause must not drop what was typed. The server's copy is
// sent as the page is left, so the box has to save before that send (#8710).
test('leaving inside the pause still sends the typed title', async () => {
  await open();
  await expect.poll(() => listed('author')).toEqual(['ida', 'iris', 'ivan']);
  const sent: Request[] = [];
  const served = window.fetch;
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.method === 'PUT') sent.push(request);
    return served(input, init);
  }) as typeof fetch;
  const box = document.querySelector(
    '#insights-title-filter',
  ) as HTMLInputElement;
  // Fake, so neither the pause nor the save's own delay can run out.
  vi.useFakeTimers();
  try {
    box.value = 'leaving soon';
    box.dispatchEvent(new Event('input'));
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    await vi.advanceTimersByTimeAsync(0);
    const bodies = await Promise.all(sent.map((request) => request.text()));
    expect(bodies.join()).toContain('leaving soon');
    box.value = '';
    box.dispatchEvent(new Event('input'));
  } finally {
    vi.useRealTimers();
  }
});

// Only the boards wait for the pause: what is typed counts at once (#8710).
test('a letter is saved and can be cleared before the pause ends', async () => {
  await open();
  await expect.poll(() => listed('author')).toEqual(['ida', 'iris', 'ivan']);
  const ranked = () =>
    [...document.querySelectorAll('#repo-issue-ranking [data-repo]')].map(
      (row) => row.getAttribute('data-repo'),
    );
  await expect.poll(ranked).toEqual(['acme/tracker', 'acme/notes']);
  vi.useFakeTimers();
  try {
    type('Item 3');
    expect(clearFiltersButton().disabled).toBe(false);
    expect(decodeURIComponent(document.cookie)).toContain('item 3');
    expect(ranked()).toEqual(['acme/tracker', 'acme/notes']);

    clearFiltersButton().click();
    vi.runAllTimers();
    flushSync();
    expect(titleBox().value).toBe('');
    expect(listed('author')).toEqual(['ida', 'iris', 'ivan']);
  } finally {
    vi.useRealTimers();
  }
});

test('the first answer landing inside the pause keeps what was typed', async () => {
  await page.viewport(1280, 900);
  history.replaceState(history.state, '', '#issues');
  await render(Insights);
  vi.useFakeTimers();
  try {
    type('It');
    vi.runAllTimers();
    type('Item ');
    answerDashboard();
    flushSync();
    expect(titleBox().value).toBe('Item ');
  } finally {
    vi.useRealTimers();
  }
});

// Insights has no Updated control, so a pick saved on a list page hides nothing.
test('a saved Updated pick leaves the closed items in', async () => {
  document.cookie = `forge-board-filters=${encodeURIComponent(
    JSON.stringify({
      shared: { updated: '60' },
      pr: {},
      issue: {},
      view: {},
    }),
  )}; path=/`;
  await open();
  await expect.poll(() => listed('author')).toEqual(['ida', 'iris', 'ivan']);
});

test('a saved pick on closed items alone waits for them', async () => {
  let release = () => {};
  serve(new Promise<void>((resolve) => (release = resolve)));
  document.cookie = `forge-board-filters=${encodeURIComponent(
    JSON.stringify({
      shared: { author: 'github:ida' },
      pr: {},
      issue: {},
      view: {},
    }),
  )}; path=/`;
  await open();
  await expect.element(picker('author')).toBeInTheDocument();
  release();
  await expect.poll(() => listed('author')).toContain('ida');
  await expect.element(picker('author')).toHaveTextContent('ida (GitHub)');
});
