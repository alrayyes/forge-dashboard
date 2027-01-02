import axe from 'axe-core';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  closedKindOf,
  compactClosed,
} from '#lib/data/closed-compact-fixture.js';
import {
  dashboardRead,
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { dialogAxe } from '#lib/dialogs/dialog-axe.js';
import Insights from './+page.svelte';

// The Insights page, mounted with the app's styles over a stubbed API.

const realFetch = window.fetch;

const pull = (forge: string, number: number, extra: object = {}) => ({
  forge,
  repo: 'somebody/app',
  number,
  title: `Pull ${number}`,
  url: `https://example.test/${number}`,
  author: 'somebody',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ci: 'success',
  ...extra,
});

const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];

// An issue that took `hours` to close, closed `agoHours` ago.
const closedIssue = (hours: number, agoHours = 1, extra: object = {}) => ({
  forge: 'foundry',
  repo: 'somebody/app',
  number: Math.round(Math.random() * 1e6),
  title: 'Closed issue',
  url: 'https://example.test/1',
  author: 'somebody',
  authorAvatarUrl: '',
  labels: [],
  createdAt: new Date(
    Date.now() - (agoHours + hours) * 3_600_000,
  ).toISOString(),
  closedAt: new Date(Date.now() - agoHours * 3_600_000).toISOString(),
  closeReason: 'completed',
  ...extra,
});

// What the closed issues' read answers, or a failure of it.
const serveClosed = (
  answer: { items: object[]; filling?: boolean } | 'fails',
) => {
  window.fetch = ((input: RequestInfo | URL) =>
    Promise.resolve(
      closedKindOf(input) === 'issues'
        ? answer === 'fails'
          ? new Response('', { status: 500 })
          : compactClosed(input, answer.items, answer.filling)
        : new Response('{}', { status: 404 }),
    )) as unknown as typeof fetch;
};

async function open({
  pullRequests = [] as object[],
  issues = [] as object[],
  width = 1280,
  closed = undefined as Parameters<typeof serveClosed>[0] | undefined,
  forges = [] as object[],
  tab = 'issues',
} = {}) {
  if (closed) serveClosed(closed);
  history.replaceState(history.state, '', `#${tab}`);
  await page.viewport(width, 844);
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges,
    pullRequests,
    issues,
    repos: [],
    firstRefreshDone: true,
  } as never);
  return render(Insights);
}

async function axeViolations() {
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  return result.violations.map((v) => v.id);
}

beforeEach(() => {
  // No saved filters on the server, and nothing else is asked for.
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 404 }),
    )) as unknown as typeof fetch;
});

afterEach(() => {
  vi.useRealTimers();
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  // The filter state is a cookie, so one test's picks would reach the next.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  history.replaceState(history.state, '', location.pathname + location.search);
});

// ---- The three tabs (#8502) ----

const selectedTab = () =>
  document
    .querySelector('[role="tab"][aria-selected="true"]')
    ?.textContent?.trim();
const headings = () =>
  all('.tabpanel .card h2')
    .filter((h) => h.offsetParent !== null)
    .map((h) => h.textContent?.trim());
// The middle of the page, where unhover goes, can be a chart row.
const pointerAway = () =>
  userEvent.hover(document.querySelector('h1') as Element);
const showTab = (name: 'Issues' | 'Pull requests' | 'Limits') =>
  page.getByRole('tab', { name }).click();
const bothKinds = {
  pullRequests: [pull('foundry', 1)],
  issues: [pull('foundry', 2)],
  forges: [{ forge: 'foundry', reachable: true, repoCount: 3, rateLimits: [] }],
};

test.each([
  ['', 'Issues'],
  ['nonsense', 'Issues'],
  ['issues', 'Issues'],
  ['pull-requests', 'Pull requests'],
  ['api-limits', 'Limits'],
])('the address #%s opens the %s tab', async (tab, name) => {
  await open({ ...bothKinds, tab });
  await expect.poll(selectedTab).toBe(name);
});

test('each tab holds its own cards, and choosing one changes the address', async () => {
  await open(bothKinds);
  await expect
    .poll(headings)
    .toEqual(['Backlog', 'Time to close', 'Issue age', 'Busiest repos']);

  await page.getByRole('tab', { name: 'Pull requests' }).click();
  expect(location.hash).toBe('#pull-requests');
  await expect
    .poll(headings)
    .toEqual([
      'Backlog',
      'Time to merge',
      'Pull request age',
      'CI status',
      'Busiest repos',
    ]);

  await page.getByRole('tab', { name: 'Limits' }).click();
  expect(location.hash).toBe('#api-limits');
  await expect.poll(headings).toEqual(['API rate limits']);
  await expect.element(page.getByRole('search')).not.toBeInTheDocument();
});

test('a later change of address changes the tab', async () => {
  await open(bothKinds);
  await expect.poll(selectedTab).toBe('Issues');

  location.hash = '#api-limits';
  await expect.poll(selectedTab).toBe('Limits');
  history.back();
  await expect.poll(selectedTab).toBe('Issues');
});

test('the tabs work by keyboard', async () => {
  await open(bothKinds);
  (page.getByRole('tab', { name: 'Issues' }).element() as HTMLElement).focus();
  await userEvent.keyboard('{ArrowRight}');
  await expect.poll(selectedTab).toBe('Pull requests');
  await userEvent.keyboard('{End}');
  await expect.poll(selectedTab).toBe('Limits');
  await userEvent.keyboard('{Home}');
  await expect.poll(selectedTab).toBe('Issues');
});

test('filters set on one tab still apply on another', async () => {
  await open(bothKinds);
  await page.getByLabelText('Filter by title').fill('nothing like it');
  await page.getByRole('tab', { name: 'Pull requests' }).click();

  await expect
    .element(page.getByLabelText('Filter by title'))
    .toHaveValue('nothing like it');
  await expect
    .poll(() => document.querySelector('#ci-status-empty')?.textContent?.trim())
    .toBe('No pull requests match your filters.');
});

test('the Dependency Dashboard toggle is only on the Issues tab', async () => {
  await open(bothKinds);
  const toggle = () =>
    document.getElementById('issue-hide-dependency-dashboard') as HTMLElement;
  await expect.poll(() => toggle()?.offsetParent).not.toBeNull();
  await page.getByRole('tab', { name: 'Pull requests' }).click();
  await expect.poll(() => toggle().offsetParent).toBeNull();
});

test.each(['issues', 'pull-requests', 'api-limits'])(
  'the %s tab has none of the removed texts',
  async (tab) => {
    await open({ ...bothKinds, tab });
    await expect.poll(() => headings().length).toBeGreaterThan(0);
    for (const gone of [
      'tracked',
      'hidden by your settings',
      'Scopes every chart',
    ]) {
      expect(document.body.textContent).not.toContain(gone);
    }
  },
);

test('a forge without a limit lines its labels up with its name', async () => {
  await open({
    tab: 'api-limits',
    forges: [
      {
        forge: 'foundry',
        reachable: true,
        repoCount: 3,
        rateLimits: [],
        capabilities: { rateLimitKind: 'unlimited' },
      },
    ],
  });
  await expect.poll(() => all('.rate-limit-note').length).toBe(2);

  // Where the text starts, past any padding.
  const start = (el: Element) =>
    el.getBoundingClientRect().left +
    parseFloat(getComputedStyle(el).paddingLeft);
  const name = start(
    document.querySelector('.rate-limit-forge-name') as Element,
  );
  const [graphql] = all('.rate-limit-forge');
  expect(start(graphql)).toBe(name);
  expect(start(all('.rate-limit-note')[0])).toBe(name);
});

test.each(['light', 'dark'])(
  'axe finds nothing on any tab at 390, 768 and 1280 in %s',
  async (theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      await open(bothKinds);
      for (const width of [390, 768, 1280]) {
        await page.viewport(width, 844);
        for (const name of ['Issues', 'Pull requests', 'Limits']) {
          await page.getByRole('tab', { name }).click();
          expect(await axeViolations(), `${name} at ${width}`).toEqual([]);
          expect(noOverflow(), `${name} at ${width}`).toBe(true);
        }
      }
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

test('Busiest repos lists the same name on two forges apart, each with its forge', async () => {
  await open({
    tab: 'pull-requests',
    pullRequests: [pull('foundry', 1), pull('citadel', 2)],
  });

  await expect.poll(() => all('#repo-pr-ranking .rank-row').length).toBe(2);
  const marks = all('#repo-pr-ranking .rank-row .forge-badge').map((el) =>
    el.textContent?.trim().toLowerCase(),
  );
  expect(marks.sort((a, b) => String(a).localeCompare(String(b)))).toEqual([
    'citadel',
    'foundry',
  ]);
  expect(await axeViolations()).toEqual([]);
});

test('filters that hide everything say so, are announced, and can be cleared', async () => {
  await open({ tab: 'pull-requests', pullRequests: [pull('foundry', 1)] });
  await page.getByLabelText('Filter by title').fill('nothing like it');

  const status = page.getByRole('status').filter({
    hasText: 'Your filters match no open pull requests.',
  });
  await expect.element(status).toBeInTheDocument();
  expect(document.querySelector('#ci-status-empty')?.textContent?.trim()).toBe(
    'No pull requests match your filters.',
  );
  expect(await axeViolations()).toEqual([]);

  await page.getByRole('button', { name: 'Clear filters' }).click();

  await expect.poll(() => all('#ci-status-chart').length).toBe(1);
  await expect.element(page.getByLabelText('Filter by title')).toHaveValue('');
  expect(document.activeElement?.getAttribute('role')).toBe('search');
});

test('with nothing open at all the cards keep their wording', async () => {
  await open({ tab: 'pull-requests' });

  await expect
    .poll(() => document.querySelector('#ci-status-empty')?.textContent?.trim())
    .toBe('No open pull requests.');
  expect(document.body.textContent).not.toContain('Your filters match');
});

test('CI status leaves only its links to be read, and every chart has a table', async () => {
  await open({
    tab: 'pull-requests',
    pullRequests: [pull('foundry', 1)],
    issues: [pull('foundry', 2)],
  });

  await expect.poll(() => all('#ci-status-chart').length).toBe(1);
  // The CI chart's links are read (#6197); nothing else in it is.
  const spoken = document.createTreeWalker(
    document.getElementById('ci-status-chart') as Node,
    NodeFilter.SHOW_TEXT,
  );
  while (spoken.nextNode()) {
    const text = spoken.currentNode.textContent?.trim();
    const holder = spoken.currentNode.parentElement;
    if (text) expect(holder?.closest('a, [aria-hidden]'), text).not.toBeNull();
  }
  for (const id of ['ci-status', 'pr-age', 'issue-age']) {
    if (id === 'issue-age') await showTab('Issues');
    const chart = document.getElementById(`${id}-chart`);
    // The age charts are read row by row, so a keyboard can walk them (#7422).
    expect(chart?.closest('[aria-hidden]'), id).toBeNull();
    expect(
      document.getElementById(`${id}-table`)?.closest('[aria-hidden]'),
      id,
    ).toBeNull();
  }
});

test('Busiest repos reads each repository and its count as one list item', async () => {
  await open({
    tab: 'pull-requests',
    pullRequests: [pull('foundry', 1), pull('foundry', 2)],
  });

  const list = page.getByRole('list', { name: 'Busiest repos' });
  await expect.element(list).toBeInTheDocument();
  const items = list.getByRole('listitem').elements();
  expect(
    // The hover label is hidden until a row is pointed at, so not read here.
    items.map((li) =>
      (li as HTMLElement).innerText.replace(/\s+/g, ' ').trim(),
    ),
  ).toEqual(['foundry somebody/app 2']);
  expect(await axeViolations()).toEqual([]);
});

const card = (name: string) => {
  const heading = all('.insights-wrap h2').find((h) => h.textContent === name);
  const box = heading?.closest('.card') ?? document.createElement('div');
  return box.getBoundingClientRect();
};

const noOverflow = () =>
  document.documentElement.scrollWidth <= window.innerWidth;

test('a wide screen lays each tab out as drawn (#8502)', async () => {
  await open({ ...bothKinds, width: 1600 });
  await expect.poll(() => all('#issue-age-chart').length).toBe(1);
  const wrap = document.querySelector('.insights-wrap') as HTMLElement;
  expect(wrap.getBoundingClientRect().width).toBe(1400);
  expect(
    document.querySelector('.filter-bar')?.getBoundingClientRect().width,
  ).toBe(1400);

  // Issues: Backlog beside Time to close over Issue age, Busiest below.
  const [backlog, close, age, busiest] = [
    'Backlog',
    'Time to close',
    'Issue age',
    'Busiest repos',
  ].map(card);
  expect(backlog.right).toBeLessThan(close.left);
  expect(backlog.top).toBe(close.top);
  expect(backlog.bottom).toBe(age.bottom);
  expect(age.left).toBe(close.left);
  expect(age.top).toBeGreaterThan(close.bottom);
  expect(busiest.top).toBeGreaterThan(age.bottom);
  expect(busiest.width).toBe(1400);
  expect(noOverflow()).toBe(true);

  await showTab('Pull requests');
  // Pull requests: the same shape, Time to merge over Pull request age, with
  // CI status and Busiest repos in halves below (#8504).
  expect(card('Backlog').right).toBeLessThan(card('Time to merge').left);
  expect(card('Backlog').top).toBe(card('Time to merge').top);
  expect(card('Backlog').bottom).toBe(card('Pull request age').bottom);
  expect(card('Pull request age').top).toBeGreaterThan(
    card('Time to merge').bottom,
  );
  expect(card('CI status').top).toBe(card('Busiest repos').top);
  expect(card('CI status').right).toBeLessThan(card('Busiest repos').left);
  expect(card('CI status').top).toBeGreaterThan(card('Backlog').bottom);

  await showTab('Limits');
  expect(card('API rate limits').width).toBe(1400);
  expect(noOverflow()).toBe(true);
});

test('a phone stacks the Issues cards in order (#8502)', async () => {
  await open({ ...bothKinds, width: 390 });
  await expect.poll(() => all('#issue-age-chart').length).toBe(1);
  const boxes = ['Backlog', 'Time to close', 'Issue age', 'Busiest repos'].map(
    card,
  );
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].top).toBeGreaterThan(boxes[i - 1].bottom);
  }
  expect(noOverflow()).toBe(true);
});

test('on a wide screen ten busiest issue repos run five to a column', async () => {
  await open({
    issues: [1, 2, 3, 4, 5, 6].map((n) =>
      pull('foundry', n, { repo: `acme/repo-${n}` }),
    ),
  });
  await expect.poll(() => all('#repo-issue-ranking .rank-row').length).toBe(6);
  const boxes = all('#repo-issue-ranking .rank-row').map((el) =>
    el.getBoundingClientRect(),
  );
  for (const box of boxes.slice(1, 5)) expect(box.left).toBe(boxes[0].left);
  expect(boxes[5].left).toBeGreaterThan(boxes[0].right);
  expect(boxes[5].top).toBe(boxes[0].top);
});

test.each([1280, 1099, 390])('no sideways scroll at %ipx', async (width) => {
  await open({
    tab: 'pull-requests',
    pullRequests: [pull('foundry', 1)],
    width,
  });
  await expect.poll(() => all('#ci-status-chart').length).toBe(1);

  expect(noOverflow()).toBe(true);
  const paired = card('CI status').top === card('Busiest repos').top;
  expect(paired).toBe(width >= 1100);
  expect(await axeViolations()).toEqual([]);
});

const sheet = () => document.querySelector<HTMLDialogElement>('#filter-sheet');

test('a phone folds the filters behind the shared Filters sheet', async () => {
  await open({
    tab: 'pull-requests',
    pullRequests: [pull('foundry', 1)],
    width: 390,
  });
  await expect.poll(() => all('#ci-status-chart').length).toBe(1);

  const trigger = page.getByRole('button', { name: 'Filters', exact: true });
  await expect.element(trigger).toBeVisible();
  // Search stays on the page (#8418); the rest is in the sheet.
  await expect.element(page.getByLabelText('Filter by title')).toBeVisible();
  await expect
    .element(page.getByLabelText('Repository', { exact: true }))
    .not.toBeInTheDocument();
  expect(document.body.textContent).not.toContain('No filters');
  // The first card starts near the top, with the filters out of the way.
  expect(card('Backlog').top).toBeLessThan(400);

  await page.getByLabelText('Filter by title').fill('nothing like it');
  // The button says how many filters are on by now.
  await page.getByRole('button', { name: 'Filters (1)' }).click();
  expect(sheet()?.open).toBe(true);
  // axe skips contrast inside the open sheet, so the helper keeps a copy of it
  // and checks that at the end, once the sheet has closed.
  const sheetAxe = dialogAxe(() => sheet() as HTMLDialogElement);
  expect(
    await sheetAxe.clean(document.body, [
      'wcag2a',
      'wcag2aa',
      'wcag21a',
      'wcag21aa',
    ]),
  ).toEqual([]);
  await expect
    .element(page.getByRole('button', { name: 'Show 0 results' }))
    .toBeVisible();
  await page.getByRole('button', { name: 'Show 0 results' }).click();

  expect(sheet()?.open).toBe(false);
  expect(document.getElementById('filters-button')?.textContent).toBe(
    'Filters (1)',
  );
  await expect
    .poll(() => document.activeElement?.textContent?.trim())
    .toBe('Filters (1)');
  expect(noOverflow()).toBe(true);
  expect(await axeViolations()).toEqual([]);

  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect
    .poll(
      () =>
        (document.getElementById('clear-filters-button') as HTMLButtonElement)
          .disabled,
    )
    .toBe(true);
  await expect
    .poll(() => document.activeElement?.textContent?.trim())
    .toBe('Filters');
  expect(await sheetAxe.contrastClean(), 'contrast').toEqual([]);
});

test('Escape closes the sheet and returns focus to the Filters button', async () => {
  await open({ pullRequests: [pull('foundry', 1)], width: 390 });
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  expect(sheet()?.open).toBe(true);
  await userEvent.keyboard('{Escape}');

  await expect.poll(() => sheet()?.open).toBe(false);
  await expect.poll(() => document.activeElement?.id).toBe('filters-button');
});

test('the Filters button counts the picks the sheet holds', async () => {
  await open({
    pullRequests: [
      pull('foundry', 1, {
        repo: 'Somebody/App',
        author: 'Somebody',
        labels: [{ name: 'Bug', color: 'ff0000' }],
      }),
      pull('foundry', 2, { repo: 'other/tool', author: 'other' }),
      // Enough left after each pick for the next control to stay offered.
      pull('foundry', 3, { repo: 'Somebody/App', author: 'other' }),
      pull('foundry', 4, {
        repo: 'Somebody/App',
        author: 'Somebody',
        labels: [{ name: 'Docs', color: '00ff00' }],
      }),
    ],
    width: 390,
    tab: 'pull-requests',
  });
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  for (const [filter, choice] of [
    ['Repo', 'Somebody/App'],
    ['Author', 'Somebody'],
    ['Label', 'Bug'],
  ]) {
    const id = `shared-${filter.toLowerCase()}-filter`;
    const button = () => document.getElementById(`${id}-button`) as HTMLElement;
    button().click();
    await page.getByRole('checkbox', { name: choice, exact: true }).click();
    button().click();
  }
  await page.getByRole('button', { name: /^Show \d+ results?$/ }).click();

  await expect
    .poll(() => document.getElementById('filters-button')?.textContent)
    .toBe('Filters (3)');
});

test('the phone sheet announces how many results the filters leave', async () => {
  await open({ pullRequests: [pull('foundry', 1)], width: 390 });
  await page.getByRole('button', { name: 'Filters', exact: true }).click();
  await page.getByLabelText('Filter by title').fill('nothing like it');

  await expect
    .poll(() => sheet()?.querySelector('#filter-sheet-count')?.textContent)
    .toBe('0 results');
});

test.each([768, 1280])('at %ipx the filters stay open', async (width) => {
  await open({ pullRequests: [pull('foundry', 1)], width });

  await expect.element(page.getByLabelText('Filter by title')).toBeVisible();
  await expect
    .element(page.getByRole('button', { name: 'Filters', exact: true }))
    .not.toBeInTheDocument();
  expect(await axeViolations()).toEqual([]);
});

// The layout keeps reading after the first complete answer, and Insights shows
// each one: the charts and the rate limits follow, and a reset time that has
// passed gives way to the next one instead of staying on "resets within a
// minute".
test.each([390, 768, 1280])(
  'a later answer updates the charts and rate limits at %ipx',
  async (width) => {
    const budget = (remaining: number, resetsAt: string) => ({
      name: 'rest',
      limit: 5000,
      remaining,
      resetsAt,
    });
    const answer = (
      pullRequests: object[],
      remaining: number,
      resetsAt: string,
    ) =>
      ({
        generatedAt: new Date().toISOString(),
        forges: [
          {
            forge: 'foundry',
            rateLimits: [budget(remaining, resetsAt)],
          },
        ],
        pullRequests,
        issues: [],
        repos: [],
        firstRefreshDone: true,
      }) as never;
    const past = new Date(Date.now() - 60_000).toISOString();
    const later = new Date(Date.now() + 30 * 60_000).toISOString();

    await page.viewport(width, 844);
    history.replaceState(history.state, '', '#pull-requests');
    settleDashboardRead(answer([pull('foundry', 1)], 100, past));
    await render(Insights);
    await expect.poll(() => all('#repo-pr-ranking .rank-row').length).toBe(1);
    await showTab('Limits');
    await expect
      .poll(() => all('.rate-limit-reset')[0]?.textContent?.trim())
      .toContain('resets within a minute');

    settleDashboardRead(
      answer(
        [pull('foundry', 1), pull('foundry', 2, { repo: 'a/b' })],
        4000,
        later,
      ),
    );

    await expect
      .poll(() => all('.rate-limit-reset')[0]?.textContent)
      .toMatch(/^resets at /);
    expect(await axeViolations()).toEqual([]);
    await showTab('Pull requests');
    await expect.poll(() => all('#repo-pr-ranking .rank-row').length).toBe(2);
    expect(await axeViolations()).toEqual([]);
  },
);

// ---- Time to close (#7420) ----

const timeCard = () => document.getElementById('time-to-close') as HTMLElement;
const timePill = (days: number) =>
  page
    .getByRole('group', { name: 'Period', exact: true })
    .getByRole('button', { name: `${days} days`, exact: true });
const figures = () =>
  Object.fromEntries(
    [...timeCard().querySelectorAll('.ttc-figures > div')].map((f) => [
      f.querySelector('dt')?.textContent?.trim(),
      f.querySelector('dd')?.textContent?.trim(),
    ]),
  );
const rows = () =>
  all('#time-to-close-chart .age-bar-row').map((row) =>
    [...row.querySelectorAll('.age-bar-label, .age-count, .ttc-share')]
      .map((cell) => cell.textContent?.trim())
      .join(' '),
  );

test('Time to close shows the figures and the five ranges with counts and shares', async () => {
  await open({
    closed: {
      items: [
        closedIssue(2),
        closedIssue(10),
        closedIssue(14),
        closedIssue(48),
        closedIssue(24 * 5),
        closedIssue(24 * 40),
      ],
    },
  });

  await expect.poll(() => rows().length).toBe(5);
  expect(rows()).toEqual([
    '<1 day 3 50%',
    '1-3 days 1 17%',
    '3-7 days 1 17%',
    '7-30 days 0 0%',
    '30+ days 1 16%',
  ]);
  expect(figures()).toEqual({
    'Half closed within': '31 hours',
    '85% closed within': '40 days',
    Closed: '6',
  });
});

test('Time to close starts on 30 days and the pills change the data and the hint', async () => {
  await open({
    closed: { items: [closedIssue(3, 24 * 20), closedIssue(3, 24 * 2)] },
  });

  await expect.poll(() => rows().length).toBe(5);
  const pill = timePill;
  await expect.element(pill(30)).toHaveAttribute('aria-pressed', 'true');
  expect(figures().Closed).toBe('2');
  expect(timeCard().textContent).toContain('closed in the last 30 days');

  await pill(7).click();
  await expect.element(pill(7)).toHaveAttribute('aria-pressed', 'true');
  expect(figures().Closed).toBe('1');
  expect(timeCard().textContent).toContain('closed in the last 7 days');
});

test('Time to close leaves out not planned and says a forge without a reason is counted', async () => {
  await open({
    closed: {
      items: [
        closedIssue(3),
        closedIssue(3, 1, { closeReason: 'not_planned' }),
        closedIssue(3, 1, { closeReason: 'unknown' }),
      ],
    },
  });

  await expect.poll(() => figures().Closed).toBe('2');
  expect(timeCard().textContent).toContain(
    'Leaves out issues closed as not planned.',
  );
  expect(timeCard().textContent).toContain(
    "Where a forge can't say why an issue closed, those closes are counted, so a not-planned close there still shows.",
  );
});

test('Time to close follows the page filters', async () => {
  await open({
    closed: {
      items: [
        closedIssue(3, 1, { title: 'Fix the parser' }),
        closedIssue(3, 1, { title: 'Write the docs' }),
      ],
    },
  });
  await expect.poll(() => figures().Closed).toBe('2');

  await page.getByLabelText('Filter by title').fill('parser');
  await expect.poll(() => figures().Closed).toBe('1');

  await page.getByLabelText('Filter by title').fill('nothing like it');
  await expect
    .poll(() => timeCard().querySelector('.empty-state')?.textContent?.trim())
    .toBe('No issues closed in the last 30 days match your filters.');
});

test('Time to close says it is still filling while the server reads the window', async () => {
  await open({ closed: { filling: true, items: [] } });

  await expect
    .poll(() => timeCard().querySelector('[role="status"]')?.textContent)
    .toContain('Still filling');
  expect(timeCard().querySelector('.empty-state')).toBeNull();
});

test('Time to close has an empty state and a failed state like its neighbours', async () => {
  await open({ closed: { items: [] } });
  await expect
    .poll(() => timeCard().querySelector('.empty-state')?.textContent?.trim())
    .toBe('No issues closed in the last 30 days.');
  expect(document.getElementById('time-to-close-table')).toBeNull();
});

test('Time to close says when it could not read the closed issues', async () => {
  await open({ closed: 'fails' });
  await expect
    .poll(() => timeCard().querySelector('.empty-state')?.textContent?.trim())
    .toBe('Data unavailable');
});

test('a screen reader gets Time to close as a table, and the chart is named', async () => {
  await open({ closed: { items: [closedIssue(3), closedIssue(30)] } });

  await expect.poll(() => rows().length).toBe(5);
  const chart = document.getElementById('time-to-close-chart');
  expect(chart?.closest('[aria-hidden]')).toBeNull();
  const table = document.getElementById('time-to-close-table');
  expect(table?.closest('[aria-hidden]')).toBeNull();
  expect(table?.querySelector('caption')?.textContent).toBe(
    'Closed issue counts by time to close',
  );
  expect(
    [...(table?.querySelectorAll('tbody tr') ?? [])].map((tr) =>
      [...tr.children].map((td) => td.textContent?.trim()),
    ),
  ).toEqual([
    ['<1 day', '1', '50%'],
    ['1-3 days', '1', '50%'],
    ['3-7 days', '0', '0%'],
    ['7-30 days', '0', '0%'],
    ['30+ days', '0', '0%'],
  ]);
});

test.each([
  [390, 'light'],
  [390, 'dark'],
  [768, 'light'],
  [1100, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
])(
  'Time to close fits and is clean in axe at %ipx in %s',
  async (width, theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      await open({
        width,
        closed: { filling: true, items: [closedIssue(3), closedIssue(90)] },
        issues: [pull('foundry', 2)],
      });
      await expect.poll(() => rows().length).toBe(5);

      expect(noOverflow()).toBe(true);
      const beside = card('Backlog').top === card('Time to close').top;
      expect(beside).toBe(width >= 1100);
      expect(card('Time to close').right).toBeLessThanOrEqual(
        window.innerWidth,
      );
      expect(await axeViolations()).toEqual([]);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

test('Time to close says Data unavailable while the dashboard read has failed, like its neighbours', async () => {
  await page.viewport(1280, 844);
  dashboardRead.lastError = 'The backend answered with an error (500).';
  await render(Insights);

  await expect
    .poll(() => timeCard().querySelector('.empty-state')?.textContent?.trim())
    .toBe('Data unavailable');
});

test('Time to close says plainly that a quiet window is quiet when no filter hid anything in it', async () => {
  await open({
    closed: {
      items: [
        closedIssue(3, 24 * 60, { title: 'Fix the parser' }),
        closedIssue(3, 24 * 60),
        closedIssue(3, 24 * 60),
        closedIssue(3, 24 * 60),
        closedIssue(3, 24 * 60),
      ],
    },
  });
  await timePill(90).click();
  await expect.poll(() => figures().Closed).toBe('5');

  await timePill(7).click();
  await page.getByLabelText('Filter by title').fill('parser');
  await expect
    .poll(() => timeCard().querySelector('.empty-state')?.textContent?.trim())
    .toBe('No issues closed in the last 7 days.');
  await page.getByLabelText('Filter by title').fill('');
});

test('Time to close follows the author filter', async () => {
  await open({
    issues: [
      pull('foundry', 1, { author: 'Alice' }),
      pull('foundry', 2, { author: 'Bob' }),
    ],
    closed: {
      items: [
        closedIssue(3, 1, { author: 'Alice' }),
        closedIssue(3, 1, { author: 'Bob' }),
        closedIssue(3, 1, { author: 'Bob' }),
      ],
    },
  });
  await expect.poll(() => figures().Closed).toBe('3');

  const button = document.getElementById('shared-author-filter-button');
  button?.click();
  await page.getByRole('checkbox', { name: 'Alice', exact: true }).click();
  button?.click();
  await expect.poll(() => figures().Closed).toBe('1');
});

// ---- Backlog (#7665) ----

const backlogCard = () => document.getElementById('backlog') as HTMLElement;
const text = (el: Element | null | undefined) =>
  (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
// The day readout is the card's one live region.
const dayReadout = () => backlogCard().querySelector('[aria-live="polite"]');
const dayLine = () => text(dayReadout());
const topFigures = () =>
  Object.fromEntries(
    all('#backlog .bl-figures > div').map((f) => [
      text(f.querySelector('dt')),
      text(f)
        .slice(text(f.querySelector('dt')).length)
        .trim(),
    ]),
  );
const cols = () => all('#backlog-chart .bl-col');
const stepButton = (name: string) =>
  page.getByRole('button', { name, exact: true });
const periodPill = (days: number) =>
  page
    .getByRole('group', { name: 'Period for backlog' })
    .getByRole('button', { name: `${days} days`, exact: true });
// An open issue that opened some hours ago.
const openIssue = (number: number, agoHours = 1) =>
  pull('foundry', number, {
    createdAt: new Date(Date.now() - agoHours * 3_600_000).toISOString(),
  });

// Only the date is frozen, so polling and timers keep running. The page's own
// `new Date()` and the fixtures then agree on what "today" is (#8306).
const freezeAt = (hour: number, minute: number) => {
  const now = new Date();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(
    new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute),
  );
};

test.each([
  ['just after midnight', 0, 30],
  ['midday', 12, 0],
])(
  'Backlog draws a slot for every day, opened up and closed down from one zero line, %s',
  async (_when, hour, minute) => {
    freezeAt(hour, minute);
    // "Today" is anchored to the start of the local day, so an issue made a few
    // hours before now never lands on yesterday between 00:00 and 04:00.
    const dayStart = new Date().setHours(0, 0, 0, 0);
    const today = {
      createdAt: new Date(dayStart).toISOString(),
      closedAt: new Date(dayStart).toISOString(),
    };
    await open({
      issues: [
        pull('foundry', 1, { createdAt: today.createdAt }),
        openIssue(2, 24 * 10),
      ],
      closed: {
        items: [
          closedIssue(3, 1, today),
          closedIssue(3, 1, today),
          closedIssue(3, 24 * 3),
        ],
      },
    });

    await expect.poll(() => cols().length).toBe(30);
    const withBar = (selector: string) =>
      cols().filter((c) => c.querySelector(selector)).length;
    expect(withBar('.bl-half.down .bl-bar')).toBeGreaterThanOrEqual(2);
    expect(withBar('.bl-half.down .bl-bar')).toBeLessThanOrEqual(3);
    expect(withBar('.bl-half.up .bl-bar')).toBeGreaterThanOrEqual(2);
    // Opened bars grow up from the zero line and closed ones down from it.
    const box = (selector: string) =>
      (
        cols()[29].querySelector(selector) as HTMLElement
      ).getBoundingClientRect();
    const zero = box('.bl-half.up').bottom;
    expect(box('.bl-half.up .bl-bar').bottom).toBeCloseTo(zero, 0);
    expect(box('.bl-half.down .bl-bar').top).toBeCloseTo(zero, 0);
    // The flow's axis runs the same way above and below zero.
    expect(
      all('#backlog-chart .bl-axis span').map((s) => s.textContent),
    ).toEqual(['3', '0', '3']);
    expect(
      document.querySelector('#backlog-line .bl-stroke')?.getAttribute('d'),
    ).toMatch(/^M[\d.]+ [\d.]+( L[\d.]+ [\d.]+){29}$/);
  },
);

test('Backlog gives Open now against the start of the period, and the typical age', async () => {
  // 2 open now, opened 1 and 10 days ago. Two more opened and closed within
  // the 30 days: 4 opened and 2 closed, so none were open before them.
  await open({
    issues: [openIssue(1, 24), openIssue(2, 24 * 10)],
    closed: {
      items: [closedIssue(24 * 3, 1), closedIssue(3, 24 * 2)],
    },
  });

  await expect.poll(() => cols().length).toBe(30);
  expect(topFigures()['Open now']).toBe('2 ↑ 2 more than 30 days ago');
  expect(topFigures()['Typical age']).toBe('5 days half are older');
  expect(dayLine()).toContain('2 open');
});

test('Backlog opens on today and the buttons step, disabling at both ends', async () => {
  freezeAt(12, 0);
  await open({
    issues: [openIssue(1, 0.01)],
    closed: { items: [closedIssue(3, 0.01), closedIssue(3, 0.01)] },
  });

  await expect.poll(() => cols().length).toBe(30);
  expect(dayLine()).toContain('2 closed');
  await expect.element(stepButton('Next day')).toBeDisabled();
  await expect.element(stepButton('Previous day')).toBeEnabled();

  await stepButton('Previous day').click();
  expect(dayLine()).toContain('0 closed');
  await expect.element(stepButton('Next day')).toBeEnabled();

  for (let i = 0; i < 28; i++) await stepButton('Previous day').click();
  await expect.element(stepButton('Previous day')).toBeDisabled();
  expect(all('#backlog-chart .bl-col.selected')[0].dataset.day).toBe(
    cols()[0].dataset.day,
  );
});

const dayCol = (index: number) => cols()[index];
const closedBarOpacity = (index: number) =>
  getComputedStyle(dayCol(index).querySelector('.bl-bar.closed') as HTMLElement)
    .opacity;
const shownDay = () =>
  all('#backlog-chart .bl-col.selected').map((c) => c.dataset.day);

async function openDays(width = 1280) {
  // Midday, so the fixtures made a few hours ago are still today: between
  // 00:00 and 03:00 their `createdAt` falls on yesterday.
  freezeAt(12, 0);
  await open({
    issues: [openIssue(1, 0.01)],
    closed: { items: [closedIssue(3, 0.01), closedIssue(3, 0.01)] },
    width,
  });
  await expect.poll(() => cols().length).toBe(30);
  // A pointer left over a column by the last test would outrank the keyboard.
  await userEvent.hover(document.querySelector('h1') as Element);
}

test('pointing at a day shows its figures, fades the other bars and goes back to the selected day on leave', async () => {
  await openDays();
  expect(dayLine()).toContain('2 closed');

  await userEvent.hover(dayCol(3));

  await expect.poll(dayLine).toContain('0 closed');
  expect(shownDay()).toEqual([dayCol(3).dataset.day]);
  await expect.poll(() => closedBarOpacity(29)).toBe('0.4');
  for (const el of backlogCard().querySelectorAll('dt, dd, .bl-axis span'))
    expect(getComputedStyle(el).opacity).toBe('1');

  await pointerAway();
  await expect.poll(dayLine).toContain('2 closed');
  expect(shownDay()).toEqual([dayCol(29).dataset.day]);
  await expect.poll(() => closedBarOpacity(29)).toBe('1');
});

test('a day the buttons selected comes back after the pointer leaves', async () => {
  await openDays();
  await stepButton('Previous day').click();
  expect(dayLine()).toContain('0 closed');

  await userEvent.hover(dayCol(29));
  await expect.poll(dayLine).toContain('2 closed');
  await pointerAway();

  await expect.poll(dayLine).toContain('0 closed');
  expect(shownDay()).toEqual([dayCol(28).dataset.day]);
});

// ---- Backlog day panel (#8228) ----

const callout = () => backlogCard().querySelector('.bl-callout') as HTMLElement;
const rect = (el: Element) => el.getBoundingClientRect();

test('the day panel is on the card at load, with today and no readout above the line chart', async () => {
  await openDays();
  expect(backlogCard().querySelector('.bl-top, .bl-day')).toBeNull();
  const panel = callout();
  expect(panel.getAttribute('aria-live')).toBe('polite');
  expect(text(panel.querySelector('b'))).not.toBe('');
  expect(text(panel)).toContain('1 open 3 opened 2 closed');
  // It sits between the legend row and the bar chart.
  expect(rect(panel).top).toBeGreaterThan(
    rect(backlogCard().querySelector('.bl-legend-row') as Element).bottom,
  );
  expect(rect(panel).bottom).toBeLessThanOrEqual(
    rect(document.getElementById('backlog-chart') as Element).top,
  );
});

test('the legend row keeps the keys, says the period totals quietly and holds the buttons', async () => {
  await openDays();
  const row = backlogCard().querySelector('.bl-legend-row') as HTMLElement;
  expect(row.closest('[aria-hidden]')).toBeNull();
  expect(text(row.querySelector('.bl-total'))).toBe(
    '30 days: 3 opened, 2 closed',
  );
  expect(
    getComputedStyle(row.querySelector('.bl-total') as Element).fontWeight,
  ).toBe('400');
  expect(row.querySelector('.bl-total b')).toBeNull();
  for (const key of row.querySelectorAll('.bl-legend > span[aria-hidden]'))
    expect(key.querySelector('.bl-key')).not.toBeNull();
  expect(row.querySelectorAll('.bl-legend > span[aria-hidden]').length).toBe(2);
  expect(row.contains(stepButton('Previous day').element())).toBe(true);
  expect(row.contains(stepButton('Next day').element())).toBe(true);
  // The buttons are on the right of the totals.
  expect(rect(stepButton('Previous day').element()).left).toBeGreaterThan(
    rect(row.querySelector('.bl-total') as Element).right,
  );
});

test.each([320, 390, 768, 1280])(
  'the day panel stays inside the card, past the axis column, at the first and last day at %ipx',
  async (width) => {
    await openDays(width);
    const plot = document.querySelector('#backlog-chart .bl-plot') as Element;
    const chart = document.getElementById('backlog-chart') as Element;
    // The plot starts after the 28px axis column.
    expect(rect(plot).left - rect(chart).left).toBe(28);
    const card = rect(backlogCard());
    const inside = (index: number) => {
      const box = rect(callout());
      expect(box.left, `left of day ${index}`).toBeGreaterThanOrEqual(
        rect(plot).left - 0.5,
      );
      expect(box.right, `right of day ${index}`).toBeLessThanOrEqual(
        rect(plot).right + 0.5,
      );
      expect(box.left).toBeGreaterThanOrEqual(card.left);
      expect(box.right).toBeLessThanOrEqual(card.right);
    };
    inside(29);
    await userEvent.hover(dayCol(0));
    await expect.poll(() => shownDay()).toEqual([dayCol(0).dataset.day]);
    inside(0);
    // The pointer is over the column it points at.
    const point = rect(backlogCard().querySelector('.bl-pointer') as Element);
    const col = rect(dayCol(0));
    expect(point.left + point.width / 2).toBeGreaterThanOrEqual(col.left - 0.5);
    expect(point.left + point.width / 2).toBeLessThanOrEqual(col.right + 0.5);
    await userEvent.hover(dayCol(15));
    await expect.poll(() => shownDay()).toEqual([dayCol(15).dataset.day]);
    inside(15);
  },
);

test('the day panel row keeps its height from one day to the next', async () => {
  await openDays(390);
  const height = () =>
    rect(backlogCard().querySelector('.bl-callrow') as Element).height;
  const before = height();
  await userEvent.hover(dayCol(3));
  await expect.poll(() => shownDay()).toEqual([dayCol(3).dataset.day]);
  expect(height()).toBe(before);
});

test('the day panel stays inside the card at 400% text on a phone', async () => {
  const style = document.createElement('style');
  style.textContent = 'html { font-size: 400% !important; }';
  document.head.append(style);
  try {
    await openDays(320);
    const plot = document.querySelector('#backlog-chart .bl-plot') as Element;
    for (const index of [29, 0]) {
      await userEvent.hover(dayCol(index));
      await expect.poll(() => shownDay()).toEqual([dayCol(index).dataset.day]);
      const box = rect(callout());
      expect(box.left).toBeGreaterThanOrEqual(rect(plot).left - 0.5);
      expect(box.right).toBeLessThanOrEqual(rect(plot).right + 0.5);
    }
  } finally {
    style.remove();
  }
});

test('with reduced motion the day panel jumps and does not slide', async () => {
  await openDays();
  const style = getComputedStyle(callout());
  expect(style.transitionProperty).not.toMatch(/left|transform|all/);
});

test('Backlog is one named tab stop with arrows and Escape', async () => {
  await openDays();
  const chart = document.querySelector(
    '#backlog-chart [data-chart]',
  ) as HTMLElement;
  expect(chart.getAttribute('role')).toBe('group');
  expect(chart.getAttribute('aria-label')).toBe('Opened and closed per day');
  const stops = () => cols().filter((col) => col.tabIndex === 0);
  await expect.poll(() => stops().length).toBe(1);

  dayCol(29).focus();
  expect(shownDay()).toEqual([dayCol(29).dataset.day]);
  await userEvent.keyboard('{ArrowLeft}');
  expect(document.activeElement).toBe(dayCol(28));
  await expect.poll(() => shownDay()).toEqual([dayCol(28).dataset.day]);
  expect(dayLine()).toContain('0 closed');
  expect(stops()).toEqual([dayCol(28)]);
  await userEvent.keyboard('{Home}');
  expect(document.activeElement).toBe(dayCol(0));
  await userEvent.keyboard('{End}');
  expect(document.activeElement).toBe(dayCol(29));
  expect(dayLine()).toContain('2 closed');

  await userEvent.keyboard('{ArrowLeft}{Escape}');
  // The figures go back to the selected day, today.
  await expect.poll(dayLine).toContain('2 closed');
  await expect.poll(() => closedBarOpacity(29)).toBe('1');
  expect(getComputedStyle(chart).outlineStyle).toBe('solid');
});

// ---- Backlog line chart shares the columns' hover (#7422) ----

const linePlot = () =>
  document.querySelector('#backlog-line .bl-plot') as HTMLElement;
// A pointer event over the line chart, over the middle of day `i`'s slot.
const overLine = (type: string, i: number, pointerType = 'mouse') => {
  const box = linePlot().getBoundingClientRect();
  linePlot().dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      pointerType,
      clientX: box.left + ((i + 0.5) / 30) * box.width,
      clientY: box.top + box.height / 2,
    }),
  );
};

test('pointing at the Open issues line shows that day like its column does', async () => {
  await openDays();
  expect(dayLine()).toContain('2 closed');

  overLine('pointerover', 3);

  await expect.poll(dayLine).toContain('0 closed');
  expect(shownDay()).toEqual([dayCol(3).dataset.day]);
  expect(dayCol(3).hasAttribute('data-active')).toBe(true);
  await expect.poll(() => closedBarOpacity(29)).toBe('0.4');

  overLine('pointermove', 7);
  await expect.poll(() => shownDay()).toEqual([dayCol(7).dataset.day]);

  linePlot().dispatchEvent(
    new PointerEvent('pointerleave', { pointerType: 'mouse' }),
  );
  await expect.poll(dayLine).toContain('2 closed');
  expect(shownDay()).toEqual([dayCol(29).dataset.day]);
  await expect.poll(() => closedBarOpacity(29)).toBe('1');
});

test('a tap on the Open issues line shows a day and goes by itself', async () => {
  await openDays(390);
  overLine('pointerover', 5, 'touch');
  overLine('pointerdown', 5, 'touch');
  overLine('pointerup', 5, 'touch');
  await expect.poll(() => shownDay()).toEqual([dayCol(5).dataset.day]);

  document
    .querySelector('h1')
    ?.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }),
    );
  await expect.poll(() => shownDay()).toEqual([dayCol(29).dataset.day]);
});

test('a tap shows a day and a tap elsewhere goes back to the selected day', async () => {
  await openDays(390);
  const tap = (target: Element) => {
    for (const type of ['pointerover', 'pointerdown', 'pointerup'])
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: 'touch' }),
      );
    target.dispatchEvent(
      new PointerEvent('pointerleave', { pointerType: 'touch' }),
    );
  };
  tap(dayCol(5));
  await expect.poll(() => shownDay()).toEqual([dayCol(5).dataset.day]);
  await expect.poll(dayLine).toContain('0 closed');
  await expect.poll(() => closedBarOpacity(29)).toBe('0.4');

  tap(document.querySelector('h1') as Element);
  await expect.poll(() => shownDay()).toEqual([dayCol(29).dataset.day]);
  await expect.poll(() => closedBarOpacity(29)).toBe('1');
});

test('each day names itself for a screen reader, with no focusable element hidden', async () => {
  await openDays();
  const plot = document.getElementById('backlog-chart') as HTMLElement;
  expect(plot.closest('[aria-hidden]')).toBeNull();
  expect(dayCol(29).getAttribute('role')).toBe('group');
  expect(dayCol(29).getAttribute('aria-label')).toBe(
    `${text(dayReadout()?.querySelector('b'))}: 1 open, 3 opened, 2 closed`,
  );
  for (const hidden of backlogCard().querySelectorAll('[aria-hidden]'))
    expect(
      hidden.querySelector('a, button, [tabindex]'),
      hidden.className,
    ).toBeNull();
  // The columns fill the plot: the chart's own spacing does not move them.
  const bars = (
    plot.querySelector('[data-chart]') as HTMLElement
  ).getBoundingClientRect();
  const area = (
    plot.querySelector('.bl-plot') as HTMLElement
  ).getBoundingClientRect();
  expect(bars.left).toBe(area.left);
  expect(bars.right).toBe(area.right);
  expect(getComputedStyle(dayCol(0)).paddingLeft).toBe('1px');
});

test('after a change of period the new days are reached by keyboard', async () => {
  await openDays();
  await periodPill(7).click();
  await expect.poll(() => cols().length).toBe(7);

  await expect
    .poll(() => cols().filter((col) => col.tabIndex === 0).length)
    .toBe(1);
  dayCol(6).focus();
  await userEvent.keyboard('{ArrowLeft}');
  expect(document.activeElement).toBe(dayCol(5));
  await expect.poll(() => shownDay()).toEqual([dayCol(5).dataset.day]);
});

test('one period drives Backlog and Time to close, and a close is counted whatever its reason', async () => {
  await open({
    closed: {
      items: [
        closedIssue(3, 24 * 20),
        closedIssue(3, 24 * 2),
        closedIssue(3, 24 * 2, { closeReason: 'not_planned' }),
      ],
    },
  });
  await expect.poll(() => cols().length).toBe(30);
  const sum = (key: string) =>
    cols().reduce((n, c) => n + Number(c.dataset[key]), 0);
  expect(sum('closed')).toBe(3);
  expect(sum('opened')).toBe(3);
  expect(text(backlogCard().querySelector('.bl-total'))).toBe(
    '30 days: 3 opened, 3 closed',
  );
  // Time to close leaves a not-planned close out, as it always did.
  expect(figures().Closed).toBe('2');

  await periodPill(7).click();
  await expect.poll(() => cols().length).toBe(7);
  expect(sum('closed')).toBe(2);
  expect(figures().Closed).toBe('1');
  await expect.element(timePill(7)).toHaveAttribute('aria-pressed', 'true');
  expect(backlogCard().textContent).toContain('over the last 7 days');
  // Back on today after the change.
  await expect.element(stepButton('Next day')).toBeDisabled();
});

test('Backlog follows the page filters, for the open issues and the closed ones alike', async () => {
  await open({
    issues: [
      pull('foundry', 1, { title: 'Fix the parser' }),
      pull('foundry', 2, { title: 'Write the docs' }),
    ],
    closed: {
      items: [
        closedIssue(3, 1, { title: 'Fix the parser' }),
        closedIssue(3, 1, { title: 'Write the docs' }),
      ],
    },
  });
  await expect.poll(() => cols().length).toBe(30);
  expect(topFigures()['Open now']).toContain('2');
  expect(text(backlogCard().querySelector('.bl-total'))).toBe(
    '30 days: 4 opened, 2 closed',
  );

  await page.getByLabelText('Filter by title').fill('parser');
  await expect
    .poll(() => text(backlogCard().querySelector('.bl-total')))
    .toBe('30 days: 2 opened, 1 closed');
  expect(topFigures()['Open now']).toContain('1');

  await page.getByLabelText('Filter by title').fill('nothing like it');
  await expect
    .poll(() =>
      backlogCard().querySelector('.empty-state')?.textContent?.trim(),
    )
    .toBe('No issues opened or closed in the last 30 days match your filters.');
  await page.getByLabelText('Filter by title').fill('');
});

test('Backlog has empty, still filling and failed states like its neighbours', async () => {
  await open({ closed: { items: [] } });
  await expect
    .poll(() =>
      backlogCard().querySelector('.empty-state')?.textContent?.trim(),
    )
    .toBe('No issues opened or closed in the last 30 days.');
});

test('Backlog says it is still filling', async () => {
  await open({ closed: { filling: true, items: [] } });
  await expect
    .poll(() => backlogCard().querySelector('[role="status"]')?.textContent)
    .toContain('Still filling');
  expect(backlogCard().querySelector('.empty-state')).toBeNull();
});

test('Backlog stays inside the page at 400% text on a phone', async () => {
  const style = document.createElement('style');
  style.textContent = 'html { font-size: 400% !important; }';
  document.head.append(style);
  try {
    await open({
      width: 320,
      issues: [
        pull('foundry', 1, {
          createdAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
        }),
      ],
      closed: { items: [closedIssue(5, 30), closedIssue(5, 60)] },
    });
    await expect.poll(() => cols().length).toBeGreaterThan(0);
    const width = document.documentElement.clientWidth;
    const past = all('#backlog *:not(.sr-only *)').filter(
      (e) => e.getBoundingClientRect().right > width + 0.5,
    );
    expect(past.map((e) => e.className)).toEqual([]);
  } finally {
    style.remove();
  }
});

test('Backlog stays inside the page at 400% text with one issue just opened', async () => {
  const style = document.createElement('style');
  style.textContent = 'html { font-size: 400% !important; }';
  document.head.append(style);
  try {
    await open({
      width: 320,
      issues: [pull('foundry', 1, { createdAt: new Date().toISOString() })],
      closed: { items: [] },
    });
    await expect.poll(() => cols().length).toBeGreaterThan(0);
    const width = document.documentElement.clientWidth;
    const past = all('#backlog *:not(.sr-only *)').filter(
      (e) => e.getBoundingClientRect().right > width + 0.5,
    );
    expect(past.map((e) => e.className)).toEqual([]);
  } finally {
    style.remove();
  }
});

test('Backlog says Data unavailable when the read fails', async () => {
  await open({ closed: 'fails' });
  await expect
    .poll(() =>
      backlogCard().querySelector('.empty-state')?.textContent?.trim(),
    )
    .toBe('Data unavailable');
});

test('a screen reader gets Backlog as a table too', async () => {
  await openDays();

  const table = document.getElementById('backlog-table');
  expect(table?.closest('[aria-hidden]')).toBeNull();
  expect(table?.querySelector('caption')?.textContent).toBe(
    'Issues open, opened and closed per day',
  );
  expect(
    [...(table?.querySelectorAll('thead th') ?? [])].map(
      (th) => th.textContent,
    ),
  ).toEqual(['Day', 'Open', 'Opened', 'Closed']);
  const body = [...(table?.querySelectorAll('tbody tr') ?? [])];
  expect(body.length).toBe(30);
  expect([...body[29].children].slice(1).map((td) => text(td))).toEqual([
    '1',
    '3',
    '2',
  ]);
});

test.each([
  [390, 'light', 7],
  [390, 'dark', 90],
  [320, 'light', 30],
  [768, 'light', 30],
  [768, 'dark', 90],
  [1100, 'dark', 7],
  [1280, 'light', 90],
  [1280, 'dark', 30],
])(
  'Backlog fits and is clean in axe at %ipx in %s with %i days',
  async (width, theme, days) => {
    document.documentElement.dataset.theme = theme;
    try {
      await open({
        width,
        closed: { items: [closedIssue(3, 0.01), closedIssue(90, 24 * 5)] },
        issues: [pull('foundry', 2)],
      });
      await expect.poll(() => cols().length).toBe(30);
      await periodPill(days).click();
      await expect.poll(() => cols().length).toBe(days);

      expect(noOverflow()).toBe(true);
      const beside = card('Backlog').top === card('Time to close').top;
      expect(beside).toBe(width >= 1100);
      expect(card('Backlog').right).toBeLessThanOrEqual(window.innerWidth);
      expect(await axeViolations()).toEqual([]);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

// Six pull requests under a day old and two about two days old: 75% and 25%.
const aged = [
  ...[1, 2, 3, 4, 5, 6].map((n) => pull('foundry', n)),
  ...[7, 8].map((n) =>
    pull('foundry', n, {
      createdAt: new Date(Date.now() - 48 * 3_600_000).toISOString(),
    }),
  ),
];

const ageRow = (bucket: string, chart = 'pr-age') =>
  document.querySelector<HTMLElement>(
    `#${chart}-chart [data-age-bucket="${bucket}"]`,
  ) as HTMLElement;
const labelOf = (row: HTMLElement) =>
  row.querySelector<HTMLElement>('[data-chart-label]') as HTMLElement;
const shownLabels = () =>
  all('[data-chart-label]')
    .filter((label) => label.checkVisibility({ visibilityProperty: true }))
    .map((label) => label.textContent?.trim());
const barOpacity = (bucket: string) =>
  getComputedStyle(
    ageRow(bucket).querySelector('[data-chart-bar]') as HTMLElement,
  ).opacity;

async function openAged(width = 1280) {
  await open({
    tab: 'pull-requests',
    pullRequests: aged,
    issues: [pull('foundry', 9)],
    width,
  });
  await expect.poll(() => all('#pr-age-chart [data-chart-row]').length).toBe(5);
  await expect.poll(() => all('.counting').length).toBe(0);
  // A pointer left over a row by the last test would show its label.
  await userEvent.hover(document.querySelector('h1') as Element);
}

test('pointing at an age row shows its share and fades only the other bars', async () => {
  await openAged();
  expect(shownLabels()).toEqual([]);

  await userEvent.hover(ageRow('1to3'));

  await expect.poll(shownLabels).toEqual(['2 of 8 · 25%']);
  await expect.poll(() => barOpacity('lt1')).toBe('0.4');
  expect(barOpacity('1to3')).toBe('1');
  expect(getComputedStyle(ageRow('1to3')).backgroundColor).not.toBe(
    getComputedStyle(ageRow('lt1')).backgroundColor,
  );
  for (const text of ageRow('lt1').querySelectorAll('span'))
    expect(getComputedStyle(text).opacity).toBe('1');

  // The label is part of its row, so the pointer can go onto it (WCAG 1.4.13).
  await userEvent.hover(labelOf(ageRow('1to3')));
  expect(shownLabels()).toEqual(['2 of 8 · 25%']);

  await pointerAway();
  await expect.poll(shownLabels).toEqual([]);
  await expect.poll(() => barOpacity('lt1')).toBe('1');
});

test('a clicked age row clears when the mouse leaves it', async () => {
  await openAged();
  await userEvent.click(ageRow('1to3'));
  await expect.poll(shownLabels).toEqual(['2 of 8 · 25%']);

  await pointerAway();

  await expect.poll(shownLabels).toEqual([]);
  await expect.poll(() => barOpacity('lt1')).toBe('1');
});

test('a row the keyboard is on keeps its label when the mouse passes over', async () => {
  await openAged();
  ageRow('lt1').focus();
  await userEvent.keyboard('{ArrowDown}');
  await userEvent.hover(ageRow('3to7'));
  await pointerAway();

  await expect.poll(shownLabels).toEqual(['2 of 8 · 25%']);
});

test('an age chart is one tab stop, arrows move between rows and Escape clears', async () => {
  await openAged();
  const stops = () =>
    all('#pr-age-chart [data-chart-row]').filter((row) => row.tabIndex === 0);
  await expect.poll(() => stops().length).toBe(1);

  ageRow('lt1').focus();
  await expect.poll(shownLabels).toEqual(['6 of 8 · 75%']);
  await userEvent.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(ageRow('1to3'));
  await expect.poll(shownLabels).toEqual(['2 of 8 · 25%']);
  expect(stops()).toEqual([ageRow('1to3')]);
  await userEvent.keyboard('{ArrowUp}{ArrowUp}');
  expect(document.activeElement).toBe(ageRow('lt1'));
  await userEvent.keyboard('{End}');
  expect(document.activeElement).toBe(ageRow('30plus'));

  await userEvent.keyboard('{Escape}');
  await expect.poll(shownLabels).toEqual([]);
  expect(document.activeElement).toBe(ageRow('30plus'));
  // The label goes, but the row the keyboard is on stays marked.
  expect(getComputedStyle(ageRow('30plus')).backgroundColor).not.toBe(
    getComputedStyle(ageRow('lt1')).backgroundColor,
  );
});

test('Escape dismisses a hovered label without moving the pointer', async () => {
  await openAged();
  await userEvent.hover(ageRow('1to3'));
  await expect.poll(shownLabels).toEqual(['2 of 8 · 25%']);

  await userEvent.keyboard('{Escape}');

  await expect.poll(shownLabels).toEqual([]);
});

test('a tap shows an age label and a tap elsewhere clears it', async () => {
  await openAged(390);
  const tap = (target: Element) => {
    for (const type of ['pointerover', 'pointerdown', 'pointerup'])
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: 'touch' }),
      );
    target.dispatchEvent(
      new PointerEvent('pointerleave', { pointerType: 'touch' }),
    );
  };

  tap(ageRow('1to3'));
  await expect.poll(shownLabels).toEqual(['2 of 8 · 25%']);

  tap(document.querySelector('h1') as Element);
  await expect.poll(shownLabels).toEqual([]);
});

test('each age chart has a name, rows that say their share, and a share column', async () => {
  await openAged();
  const chart = document.getElementById('pr-age-chart') as HTMLElement;
  expect(chart.getAttribute('role')).toBe('group');
  expect(chart.getAttribute('aria-label')).toBe('Pull request age');
  expect(ageRow('1to3').getAttribute('role')).toBe('img');
  expect(ageRow('1to3').getAttribute('aria-label')).toBe(
    '1-3 days: 2 of 8 · 25%',
  );
  expect(
    all('#pr-age-table tbody tr:nth-child(2) td').map((td) => td.textContent),
  ).toEqual(['1-3 days', '2', '25%']);
  await showTab('Issues');
  expect(
    document.getElementById('issue-age-chart')?.getAttribute('aria-label'),
  ).toBe('Issue age');
});

test.each([
  [390, 'light'],
  [390, 'dark'],
  [768, 'light'],
  [768, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
])(
  'a shown age label stays in its row and is clean in axe at %ipx in %s',
  async (width, theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      await openAged(width);
      // The full bar, the short one and an empty one.
      for (const bucket of ['lt1', '1to3', '30plus']) {
        const row = ageRow(bucket);
        row.focus();
        await expect.poll(() => shownLabels().length).toBe(1);
        const outer = row.getBoundingClientRect();
        const inner = labelOf(row).getBoundingClientRect();
        expect(inner.left).toBeGreaterThanOrEqual(outer.left);
        expect(inner.right).toBeLessThanOrEqual(outer.right);
        expect(inner.top).toBeGreaterThanOrEqual(outer.top);
        expect(inner.bottom).toBeLessThanOrEqual(outer.bottom);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        window.innerWidth,
      );
      expect(await axeViolations()).toEqual([]);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

// WCAG 1.4.10: the text four times over on the narrowest phone.
test('age labels never make the page scroll sideways at 400% and 320px', async () => {
  const root = document.documentElement;
  const sideways = () => root.scrollWidth - root.clientWidth;
  root.style.fontSize = '400%';
  try {
    await openAged(320);
    expect(sideways(), 'with no label shown').toBeLessThanOrEqual(0);
    for (const bucket of ['lt1', '1to3', '30plus']) {
      ageRow(bucket).focus();
      await expect.poll(() => shownLabels().length).toBe(1);
      expect(sideways(), `with ${bucket} shown`).toBeLessThanOrEqual(0);
    }
  } finally {
    root.style.fontSize = '';
  }
});

// ---- Time to close hover and focus (#7422) ----

// Two closed in under a day, one in two days and one in forty: 50%, 25%, 25%.
const closedMix = {
  items: [
    closedIssue(2),
    closedIssue(10),
    closedIssue(48),
    closedIssue(24 * 40),
  ],
};
const closeRow = (bucket: string) => ageRow(bucket, 'time-to-close');
const closeBarOpacity = (bucket: string) =>
  getComputedStyle(
    closeRow(bucket).querySelector('[data-chart-bar]') as HTMLElement,
  ).opacity;

async function openClosed(width = 1280) {
  await open({ closed: closedMix, width });
  await expect
    .poll(() => all('#time-to-close-chart [data-chart-row]').length)
    .toBe(5);
  // A pointer left over a row by the last test would outrank the keyboard.
  await userEvent.hover(document.querySelector('h1') as Element);
}

test('pointing at a Time to close row shows its running total and fades only the other bars', async () => {
  await openClosed();
  expect(shownLabels()).toEqual([]);

  await userEvent.hover(closeRow('1to3'));

  await expect.poll(shownLabels).toEqual(['75% within 3 days']);
  await expect.poll(() => closeBarOpacity('lt1')).toBe('0.4');
  expect(closeBarOpacity('1to3')).toBe('1');
  for (const text of closeRow('lt1').querySelectorAll(
    '.age-bar-label, .age-count, .ttc-share',
  ))
    expect(getComputedStyle(text).opacity).toBe('1');

  await pointerAway();
  await expect.poll(shownLabels).toEqual([]);
});

test('the last Time to close row says its count of the whole, not a running total', async () => {
  await openClosed();

  closeRow('30plus').focus();

  await expect.poll(shownLabels).toEqual(['1 of 4']);
});

test('Time to close is one named tab stop with arrows and Escape, and nothing focusable is hidden', async () => {
  await openClosed();
  const chart = document.getElementById('time-to-close-chart') as HTMLElement;
  expect(chart.getAttribute('role')).toBe('group');
  expect(chart.getAttribute('aria-label')).toBe('Time to close');
  expect(chart.closest('[aria-hidden]')).toBeNull();
  expect(chart.querySelector('[aria-hidden]')).toBeNull();
  expect(closeRow('1to3').getAttribute('role')).toBe('img');
  expect(closeRow('1to3').getAttribute('aria-label')).toBe(
    '1-3 days: 1 closed, 25%',
  );
  const stops = () =>
    all('#time-to-close-chart [data-chart-row]').filter(
      (row) => row.tabIndex === 0,
    );
  expect(stops()).toEqual([closeRow('lt1')]);

  closeRow('lt1').focus();
  await userEvent.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(closeRow('1to3'));
  await expect.poll(shownLabels).toEqual(['75% within 3 days']);
  await userEvent.keyboard('{Escape}');
  await expect.poll(shownLabels).toEqual([]);
});

test.each([
  [390, 'light'],
  [390, 'dark'],
  [768, 'light'],
  [768, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
])(
  'a shown Time to close label stays in its row and is clean in axe at %ipx in %s',
  async (width, theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      await openClosed(width);
      for (const bucket of ['lt1', '1to3', '30plus']) {
        const row = closeRow(bucket);
        row.focus();
        await expect
          .poll(() =>
            labelOf(row).checkVisibility({ visibilityProperty: true }),
          )
          .toBe(true);
        const outer = row.getBoundingClientRect();
        const inner = labelOf(row).getBoundingClientRect();
        expect(inner.left).toBeGreaterThanOrEqual(outer.left);
        expect(inner.right).toBeLessThanOrEqual(outer.right);
        expect(inner.top).toBeGreaterThanOrEqual(outer.top);
        expect(inner.bottom).toBeLessThanOrEqual(outer.bottom);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        window.innerWidth,
      );
      expect(await axeViolations()).toEqual([]);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

// ---- Motion (#7423) ----

test('the figures hold their final text while they count, so nothing moves', async () => {
  await open({ closed: { items: [closedIssue(48), closedIssue(48)] } });
  await expect.poll(() => figures().Closed).toBe('2');
  expect(figures()['Half closed within']).toBe('2 days');

  const count = timeCard().querySelector('.ttc-figures .count-up');
  const width = () => (count as HTMLElement).getBoundingClientRect().width;
  const first = width();
  await expect
    .poll(() => timeCard().querySelectorAll('.counting').length)
    .toBe(0);
  expect(width()).toBe(first);
});

test('with reduced motion nothing counts and the bars are full at once', async () => {
  const realMatchMedia = window.matchMedia.bind(window);
  window.matchMedia = (query) =>
    query.includes('prefers-reduced-motion')
      ? ({ matches: true } as MediaQueryList)
      : realMatchMedia(query);
  try {
    await open({ closed: { items: [closedIssue(2)] } });
    await expect.poll(() => rows().length).toBe(5);
    expect(document.querySelectorAll('.counting').length).toBe(0);
    expect(
      all('#time-to-close-chart .age-bar-fill').map((bar) => bar.style.width),
    ).toEqual(['100%', '0%', '0%', '0%', '0%']);
  } finally {
    window.matchMedia = realMatchMedia;
  }
});

// A count going down starts wider than it ends: in a column of counts it has
// to grow leftwards, away from the next column and the card's edge.
test('a count going down stays anchored to its column, and left under a heading', async () => {
  await open({
    closed: {
      items: [
        ...Array.from({ length: 12 }, () => closedIssue(3, 24 * 20)),
        closedIssue(48),
      ],
    },
  });
  await expect.poll(() => figures().Closed).toBe('13');
  await expect
    .poll(() => timeCard().querySelectorAll('.counting').length)
    .toBe(0);

  // No frames and no time passing, so the draw stays on its first step.
  const now = vi.spyOn(performance, 'now').mockReturnValue(performance.now());
  vi.useFakeTimers({
    toFake: ['requestAnimationFrame', 'cancelAnimationFrame'],
  });
  try {
    await timePill(7).click();
    const overlay = (selector: string) => {
      const count = timeCard().querySelector(
        `${selector} .counting`,
      ) as HTMLElement;
      const style = getComputedStyle(count, '::after');
      return {
        step: count.dataset.step,
        left: Number.parseFloat(style.left),
        right: Number.parseFloat(style.right),
      };
    };
    for (const [column, step] of [
      ['.age-count', '12'],
      ['.ttc-share', '92%'],
    ]) {
      const drawn = overlay(`[data-age-bucket="lt1"] ${column}`);
      expect(drawn.step).toBe(step);
      expect(drawn.right).toBe(0);
      expect(drawn.left).toBeLessThan(0);
    }
    const heading = overlay('.ttc-figures > div:last-child');
    expect(heading.step).toBe('13');
    expect(heading.left).toBe(0);
  } finally {
    vi.useRealTimers();
    now.mockRestore();
  }
});

// Rate-limit headroom: one row per forge, a gauge for each budget it reports.
const budget = (
  limit: number,
  remaining: number,
  extra: { secs?: number; pollCost?: object } = {},
) => ({
  limit,
  remaining,
  resetsAt: new Date(Date.now() + (extra.secs ?? 41 * 60) * 1000).toISOString(),
  ...(extra.pollCost ? { pollCost: extra.pollCost } : {}),
});
const forgeRow = (forge: string, rateLimits: { name: string }[] = []) => ({
  forge,
  reachable: true,
  repoCount: 3,
  rateLimits,
});
const gauge = (forge: string, kind: string) =>
  document.querySelector<HTMLElement>(
    `[data-forge="${forge}"] [data-rate-limit-kind="${kind}"]`,
  );

test('Rate-limit headroom shows remaining and limit for each budget a forge reports', async () => {
  await open({
    tab: 'api-limits',
    forges: [
      forgeRow('github', [
        { name: 'graphql', ...budget(5000, 4321) },
        { name: 'rest', ...budget(5000, 4922) },
      ]),
    ],
  });

  const graphql = gauge('github', 'GraphQL');
  const rest = gauge('github', 'REST');
  expect(graphql?.textContent).toContain('4,321');
  expect(graphql?.textContent).toContain('5,000');
  expect(rest?.textContent).toContain('4,922');
  expect(rest?.textContent).toContain('5,000');
});

test("Rate-limit headroom shows the last poll's point cost on GraphQL only (#440)", async () => {
  await open({
    tab: 'api-limits',
    forges: [
      forgeRow('github', [
        {
          name: 'graphql',
          ...budget(5000, 4321, { pollCost: { state: 'known', points: 7 } }),
        },
        { name: 'rest', ...budget(5000, 4922) },
      ]),
    ],
  });

  expect(gauge('github', 'GraphQL')?.textContent).toContain(
    'Last poll cost 7 points',
  );
  expect(gauge('github', 'REST')?.textContent).not.toContain('Last poll cost');
});

test('Rate-limit headroom never words an unknown poll cost as zero points', async () => {
  await open({
    tab: 'api-limits',
    forges: [
      forgeRow('github', [
        {
          name: 'graphql',
          ...budget(5000, 4321, { pollCost: { state: 'unknown' } }),
        },
      ]),
    ],
  });

  const text = gauge('github', 'GraphQL')?.textContent ?? '';
  expect(text).toContain('4,321');
  expect(text).not.toContain('Last poll cost');
  // "5,000 points left" is right and ends in "0 points".
  expect(text).not.toMatch(/\b0 points/);
});

test("Rate-limit headroom says a budget isn't reported, with no bar", async () => {
  await open({ tab: 'api-limits', forges: [forgeRow('forgejo')] });

  const row = document.querySelector<HTMLElement>('[data-forge="forgejo"]');
  expect(row?.textContent).toContain('Not reported.');
  expect(gauge('forgejo', 'GraphQL')).toBeNull();
  expect(gauge('forgejo', 'REST')).toBeNull();
  expect(row?.querySelector('.rate-limit-bar')).toBeNull();
});

test('Rate-limit headroom says a forge with no limit has none, with no bar (#8355)', async () => {
  await open({
    tab: 'api-limits',
    forges: [
      {
        ...forgeRow('forgejo'),
        capabilities: { rateLimitKind: 'unlimited' },
      },
      { ...forgeRow('github'), capabilities: { rateLimitKind: 'limited' } },
    ],
  });

  const row = (forge: string) =>
    document.querySelector<HTMLElement>(`[data-forge="${forge}"]`);
  expect(row('forgejo')?.textContent).toContain('No limit.');
  expect(row('forgejo')?.textContent).not.toContain('Not reported.');
  expect(row('forgejo')?.querySelector('.rate-limit-bar')).toBeNull();
  expect(row('github')?.textContent).toContain('Not reported.');
  expect(row('github')?.textContent).not.toContain('No limit.');
});

test('Rate-limit headroom calls an exhausted budget exceeded, styled apart from a low one', async () => {
  await open({
    tab: 'api-limits',
    forges: [
      forgeRow('github', [{ name: 'rest', ...budget(5000, 0, { secs: 90 }) }]),
    ],
  });

  const rest = gauge('github', 'REST');
  expect(rest?.className).toMatch(/rl-exhausted/);
  expect(rest?.querySelector('.rate-limit-reset')?.textContent).toContain(
    'Rate limit exceeded',
  );
});

// ---- CI status hover and focus (#7422) ----

const ciRows = [
  ...[1, 2, 3, 4].map((n) => pull('foundry', n, { ci: 'success' })),
  ...[5, 6].map((n) => pull('foundry', n, { ci: 'failure' })),
  ...[7, 8].map((n) => pull('foundry', n, { ci: 'pending' })),
];
const ciRow = (state: string) =>
  document.querySelector<HTMLElement>(
    `#ci-status-chart [data-ci-status="${state}"]`,
  ) as HTMLElement;
const ciOpacity = (state: string) =>
  getComputedStyle(
    ciRow(state).querySelector('[data-chart-bar]') as HTMLElement,
  ).opacity;

async function openCi(width = 1280) {
  await open({
    tab: 'pull-requests',
    pullRequests: ciRows,
    issues: [pull('foundry', 9)],
    width,
  });
  await expect
    .poll(() => all('#ci-status-chart [data-chart-row]').length)
    .toBe(6);
}

test('pointing at a CI status row shows its share and fades only the other bars', async () => {
  await openCi();
  expect(shownLabels()).toEqual([]);

  await userEvent.hover(ciRow('failure'));

  await expect.poll(shownLabels).toEqual(['2 of 8 · 25%']);
  await expect.poll(() => ciOpacity('success')).toBe('0.4');
  expect(ciOpacity('failure')).toBe('1');
  await expect.poll(() => all('.counting').length).toBe(0);
  for (const text of ciRow('success').querySelectorAll('span'))
    expect(getComputedStyle(text).opacity).toBe('1');

  await pointerAway();
  await expect.poll(shownLabels).toEqual([]);
  await expect.poll(() => ciOpacity('success')).toBe('1');
});

test('CI status is one named tab stop with arrows and Escape', async () => {
  await openCi();
  const chart = document.getElementById('ci-status-chart') as HTMLElement;
  expect(chart.getAttribute('role')).toBe('group');
  expect(chart.getAttribute('aria-label')).toBe('CI status');
  const stops = () =>
    all('#ci-status-chart [data-chart-row]').filter(
      (row) => row.tabIndex === 0,
    );
  await expect.poll(() => stops().length).toBe(1);

  ciRow('success').focus();
  await expect.poll(shownLabels).toEqual(['4 of 8 · 50%']);
  await userEvent.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(ciRow('failure'));
  await expect.poll(shownLabels).toEqual(['2 of 8 · 25%']);
  await userEvent.keyboard('{End}');
  expect(document.activeElement).toBe(ciRow('none'));
  await expect.poll(shownLabels).toEqual(['0 of 8 · 0%']);

  await userEvent.keyboard('{Escape}');
  await expect.poll(shownLabels).toEqual([]);
});

test('a tap shows a CI status label and a tap elsewhere clears it', async () => {
  await openCi(390);
  const tap = (target: Element) => {
    for (const type of ['pointerover', 'pointerdown', 'pointerup'])
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: 'touch' }),
      );
    target.dispatchEvent(
      new PointerEvent('pointerleave', { pointerType: 'touch' }),
    );
  };
  tap(ciRow('pending'));
  await expect.poll(shownLabels).toEqual(['2 of 8 · 25%']);
  tap(document.querySelector('h1') as Element);
  await expect.poll(shownLabels).toEqual([]);
});

test('CI status rows say their share, the table has a share column, and the count links stay', async () => {
  await openCi();
  expect(ciRow('failure').getAttribute('aria-label')).toBe(
    'Failing: 2 of 8 · 25%',
  );
  expect(all('#ci-status-table thead th').map((th) => th.textContent)).toEqual([
    'Status',
    'Count',
    'Share',
  ]);
  expect(
    all('#ci-status-table tbody tr:nth-child(2) td').map(
      (td) => td.textContent,
    ),
  ).toEqual(['Failing', '2', '25%']);
  const chart = document.getElementById('ci-status-chart') as HTMLElement;
  // Nothing a keyboard can reach is hidden from a screen reader.
  for (const hidden of chart.querySelectorAll('[aria-hidden]'))
    expect(
      hidden.querySelector('a, button, [tabindex]'),
      hidden.className,
    ).toBeNull();
  // A count link is its own stop, and reaching it shows its row's label.
  const link = ciRow('failure').querySelector('a') as HTMLAnchorElement;
  expect(link.getAttribute('href')).toContain('ci=failing');
  link.focus();
  await expect.poll(shownLabels).toEqual(['2 of 8 · 25%']);
});

test.each([
  [390, 'light'],
  [390, 'dark'],
  [768, 'light'],
  [768, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
])(
  'a shown CI status label stays in its row and is clean in axe at %ipx in %s',
  async (width, theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      await openCi(width);
      for (const state of ['success', 'failure', 'none']) {
        const row = ciRow(state);
        row.focus();
        await expect.poll(() => shownLabels().length).toBe(1);
        const outer = row.getBoundingClientRect();
        const inner = labelOf(row).getBoundingClientRect();
        expect(inner.left).toBeGreaterThanOrEqual(outer.left);
        expect(inner.right).toBeLessThanOrEqual(outer.right);
        expect(inner.top).toBeGreaterThanOrEqual(outer.top);
        expect(inner.bottom).toBeLessThanOrEqual(outer.bottom);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        window.innerWidth,
      );
      expect(await axeViolations()).toEqual([]);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

// ---- Busiest repos hover and focus (#7422) ----

const rankPulls = [
  ...[1, 2, 3, 4].map((n) => pull('foundry', n, { repo: 'acme/storefront' })),
  ...[5, 6].map((n) => pull('foundry', n, { repo: 'acme/billing' })),
  ...[7, 8].map((n) => pull('foundry', n, { repo: 'acme/docs' })),
];
const rankIssues = [
  ...[11, 12, 13].map((n) => pull('foundry', n, { repo: 'acme/storefront' })),
  pull('foundry', 14, { repo: 'acme/billing' }),
];
const rankRow = (list: 'pr' | 'issue', repo: string) =>
  all(`#repo-${list}-ranking [data-chart-row]`).find(
    (row) => row.dataset.repo === repo,
  ) as HTMLElement;
const rankOpacity = (list: 'pr' | 'issue', repo: string) =>
  getComputedStyle(
    rankRow(list, repo).querySelector('[data-chart-bar]') as HTMLElement,
  ).opacity;

async function openRanked(width = 1280, tab = 'pull-requests') {
  await open({ pullRequests: rankPulls, issues: rankIssues, width, tab });
  const [list, count] = tab === 'issues' ? ['issue', 2] : ['pr', 3];
  await expect
    .poll(() => all(`#repo-${list}-ranking [data-chart-row]`).length)
    .toBe(count);
  await expect.poll(() => all('.counting').length).toBe(0);
  // A pointer left over a row by the last test would outrank the keyboard.
  await userEvent.hover(document.querySelector('h1') as Element);
}

test('pointing at a busiest repo row shows its share of the open total and fades only the other bars', async () => {
  await openRanked();
  expect(shownLabels()).toEqual([]);

  await userEvent.hover(rankRow('pr', 'acme/billing'));

  await expect.poll(shownLabels).toEqual(['25% of 8 open']);
  await expect.poll(() => rankOpacity('pr', 'acme/storefront')).toBe('0.4');
  expect(rankOpacity('pr', 'acme/billing')).toBe('1');
  for (const text of rankRow('pr', 'acme/storefront').querySelectorAll('span'))
    expect(getComputedStyle(text).opacity).toBe('1');

  await pointerAway();
  await expect.poll(shownLabels).toEqual([]);
  await expect.poll(() => rankOpacity('pr', 'acme/storefront')).toBe('1');

  await showTab('Issues');
  await userEvent.hover(rankRow('issue', 'acme/storefront'));
  await expect.poll(shownLabels).toEqual(['75% of 4 open']);
});

test('each busiest repos list is one named tab stop with arrows and Escape', async () => {
  await openRanked();
  for (const list of ['issue', 'pr'] as const) {
    // By the address, so no pointer takes the focus ring's modality.
    location.hash = list === 'pr' ? '#pull-requests' : '#issues';
    await expect
      .poll(() => document.getElementById(`repo-${list}-ranking`))
      .not.toBeNull();
    const chart = document.getElementById(
      `repo-${list}-ranking`,
    ) as HTMLElement;
    expect(chart.getAttribute('role')).toBe('list');
    expect(chart.hasAttribute('data-chart')).toBe(true);
    expect(chart.getAttribute('aria-labelledby')).toBe(
      `repo-${list}-ranking-heading`,
    );
    expect(
      document.getElementById(chart.getAttribute('aria-labelledby') as string)
        ?.textContent,
    ).toBe('Busiest repos');
    expect(
      all(`#repo-${list}-ranking [data-chart-row]`).filter(
        (row) => row.tabIndex === 0,
      ),
    ).toHaveLength(1);
  }

  rankRow('pr', 'acme/storefront').focus();
  await expect.poll(shownLabels).toEqual(['50% of 8 open']);
  await userEvent.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(rankRow('pr', 'acme/billing'));
  await expect.poll(shownLabels).toEqual(['25% of 8 open']);
  // The chart takes the focus ring, as the other charts do.
  expect(
    getComputedStyle(document.getElementById('repo-pr-ranking') as Element)
      .outlineStyle,
  ).toBe('solid');
  await userEvent.keyboard('{End}');
  expect(document.activeElement).toBe(rankRow('pr', 'acme/docs'));

  await userEvent.keyboard('{Escape}');
  await expect.poll(shownLabels).toEqual([]);
});

test('a tap shows a busiest repo label and a tap elsewhere clears it', async () => {
  await openRanked(390, 'issues');
  const tap = (target: Element) => {
    for (const type of ['pointerover', 'pointerdown', 'pointerup'])
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: 'touch' }),
      );
    target.dispatchEvent(
      new PointerEvent('pointerleave', { pointerType: 'touch' }),
    );
  };
  tap(rankRow('issue', 'acme/billing'));
  await expect.poll(shownLabels).toEqual(['25% of 4 open']);
  tap(document.querySelector('h1') as Element);
  await expect.poll(shownLabels).toEqual([]);
});

test('busiest repo rows say their share and the count links stay', async () => {
  await openRanked();
  expect(rankRow('pr', 'acme/storefront').getAttribute('aria-label')).toBe(
    'acme/storefront: 4, 50% of 8 open',
  );
  const chart = document.getElementById('repo-pr-ranking') as HTMLElement;
  // Nothing a keyboard can reach is hidden from a screen reader.
  for (const hidden of chart.querySelectorAll('[aria-hidden]'))
    expect(
      hidden.querySelector('a, button, [tabindex]'),
      hidden.className,
    ).toBeNull();
  // A count link is its own stop, and reaching it shows its row's label.
  const link = rankRow('pr', 'acme/billing').querySelector(
    'a',
  ) as HTMLAnchorElement;
  expect(link.getAttribute('href')).toContain('repo=');
  link.focus();
  await expect.poll(shownLabels).toEqual(['25% of 8 open']);
});

test.each([
  [390, 'light'],
  [390, 'dark'],
  [768, 'light'],
  [768, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
])(
  'a shown busiest repo label sits left of the count, stays in its row and is clean in axe at %ipx in %s',
  async (width, theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      await openRanked(width);
      for (const [list, repo] of [
        ['pr', 'acme/storefront'],
        ['pr', 'acme/docs'],
        ['issue', 'acme/billing'],
      ] as const) {
        if (list === 'issue') await showTab('Issues');
        const row = rankRow(list, repo);
        row.focus();
        await expect.poll(() => shownLabels().length).toBe(1);
        const outer = row.getBoundingClientRect();
        const inner = labelOf(row).getBoundingClientRect();
        const count = (
          row.querySelector('.rank-count') as HTMLElement
        ).getBoundingClientRect();
        expect(inner.left).toBeGreaterThanOrEqual(outer.left);
        expect(inner.right).toBeLessThanOrEqual(count.left);
        // Flush against the count, not stranded at the row's start.
        expect(count.left - inner.right).toBeLessThanOrEqual(10);
        expect(inner.top).toBeGreaterThanOrEqual(outer.top);
        expect(inner.bottom).toBeLessThanOrEqual(outer.bottom);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        window.innerWidth,
      );
      expect(await axeViolations()).toEqual([]);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

// ---- API rate limits hover and focus (#7422) ----

const limitForges = [
  forgeRow('github', [
    { name: 'graphql', ...budget(5000, 4000) },
    { name: 'rest', ...budget(5000, 1000) },
  ]),
  forgeRow('forgejo', [{ name: 'rest', ...budget(100, 0) }]),
];
const limitRow = (forge: string, kind: string) =>
  document.querySelector<HTMLElement>(
    `#rate-limit-list [data-forge="${forge}"] [data-rate-limit-kind="${kind}"]`,
  ) as HTMLElement;
const limitOpacity = (forge: string, kind: string) =>
  getComputedStyle(
    limitRow(forge, kind).querySelector('[data-chart-bar]') as HTMLElement,
  ).opacity;

async function openLimits(width = 1280) {
  await open({ tab: 'api-limits', forges: limitForges, width });
  await expect
    .poll(() => all('#rate-limit-list [data-chart-row]').length)
    .toBe(3);
  // A pointer left over a row by the last test would outrank the keyboard.
  await userEvent.hover(document.querySelector('h1') as Element);
}

test('pointing at a rate limit shows how much is left and fades only the other bars', async () => {
  await openLimits();
  expect(shownLabels()).toEqual([]);

  await userEvent.hover(limitRow('github', 'REST'));

  await expect.poll(shownLabels).toEqual(['20% left']);
  await expect.poll(() => limitOpacity('github', 'GraphQL')).toBe('0.4');
  expect(limitOpacity('github', 'REST')).toBe('1');
  // The whole list is one chart, so the other forge's bar fades too.
  expect(limitOpacity('forgejo', 'REST')).toBe('0.4');
  for (const text of limitRow('github', 'GraphQL').querySelectorAll('span'))
    expect(getComputedStyle(text).opacity).toBe('1');

  await pointerAway();
  await expect.poll(shownLabels).toEqual([]);
  await expect.poll(() => limitOpacity('github', 'GraphQL')).toBe('1');
});

test('the rate limits are one named tab stop with arrows and Escape', async () => {
  await openLimits();
  const chart = document.getElementById('rate-limit-list') as HTMLElement;
  expect(chart.getAttribute('role')).toBe('group');
  expect(chart.getAttribute('aria-label')).toBe('API rate limits');
  const stops = () =>
    all('#rate-limit-list [data-chart-row]').filter(
      (row) => row.tabIndex === 0,
    );
  await expect.poll(() => stops().length).toBe(1);

  limitRow('github', 'GraphQL').focus();
  await expect.poll(shownLabels).toEqual(['80% left']);
  await userEvent.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(limitRow('github', 'REST'));
  await expect.poll(shownLabels).toEqual(['20% left']);
  await userEvent.keyboard('{End}');
  expect(document.activeElement).toBe(limitRow('forgejo', 'REST'));
  await expect.poll(shownLabels).toEqual(['0% left']);

  await userEvent.keyboard('{Escape}');
  await expect.poll(shownLabels).toEqual([]);
});

test('a tap shows a rate limit label and a tap elsewhere clears it', async () => {
  await openLimits(390);
  const tap = (target: Element) => {
    for (const type of ['pointerover', 'pointerdown', 'pointerup'])
      target.dispatchEvent(
        new PointerEvent(type, { bubbles: true, pointerType: 'touch' }),
      );
    target.dispatchEvent(
      new PointerEvent('pointerleave', { pointerType: 'touch' }),
    );
  };
  tap(limitRow('github', 'GraphQL'));
  await expect.poll(shownLabels).toEqual(['80% left']);
  tap(document.querySelector('h1') as Element);
  await expect.poll(shownLabels).toEqual([]);
});

test('a rate limit names its forge, what is left and the share, and a budget not reported is no row', async () => {
  await open({
    tab: 'api-limits',
    forges: [...limitForges, forgeRow('gitea')],
  });
  await expect
    .poll(() => all('#rate-limit-list [data-chart-row]').length)
    .toBe(3);
  expect(limitRow('github', 'GraphQL').getAttribute('aria-label')).toBe(
    'github GraphQL: 4,000 of 5,000 points left, 80% left',
  );
  expect(limitRow('github', 'REST').getAttribute('role')).toBe('group');
  const chart = document.getElementById('rate-limit-list') as HTMLElement;
  expect(chart.closest('[aria-hidden]')).toBeNull();
  // Nothing a keyboard can reach is hidden from a screen reader.
  for (const hidden of chart.querySelectorAll('[aria-hidden]'))
    expect(
      hidden.querySelector('a, button, [tabindex]'),
      hidden.className,
    ).toBeNull();
  expect(
    all('#rate-limit-list [data-forge="gitea"] [data-chart-row]'),
  ).toHaveLength(0);
});

test('rate limits that arrive after the page opened are reached by keyboard too', async () => {
  await open({ tab: 'api-limits', forges: [] });
  expect(all('#rate-limit-list [data-chart-row]')).toHaveLength(0);

  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: limitForges,
    pullRequests: [],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  await expect
    .poll(() => all('#rate-limit-list [data-chart-row]').length)
    .toBe(3);

  await expect
    .poll(
      () =>
        all('#rate-limit-list [data-chart-row]').filter((r) => r.tabIndex === 0)
          .length,
    )
    .toBe(1);
  limitRow('github', 'GraphQL').focus();
  await userEvent.keyboard('{ArrowDown}');
  expect(document.activeElement).toBe(limitRow('github', 'REST'));
  await expect.poll(shownLabels).toEqual(['20% left']);
});

test.each([
  [390, 'light'],
  [390, 'dark'],
  [768, 'light'],
  [768, 'dark'],
  [1280, 'light'],
  [1280, 'dark'],
])(
  'a shown rate limit label stays in its row and is clean in axe at %ipx in %s',
  async (width, theme) => {
    document.documentElement.dataset.theme = theme;
    try {
      await openLimits(width);
      for (const [forge, kind] of [
        ['github', 'GraphQL'],
        ['github', 'REST'],
        ['forgejo', 'REST'],
      ]) {
        const row = limitRow(forge, kind);
        row.focus();
        await expect.poll(() => shownLabels().length).toBe(1);
        const outer = row.getBoundingClientRect();
        const inner = labelOf(row).getBoundingClientRect();
        expect(inner.left).toBeGreaterThanOrEqual(outer.left);
        expect(inner.right).toBeLessThanOrEqual(outer.right);
        expect(inner.top).toBeGreaterThanOrEqual(outer.top);
        expect(inner.bottom).toBeLessThanOrEqual(outer.bottom);
        // On the bar's own line, so it does not hide the count or the reset.
        const bar = (
          row.querySelector('[data-chart-track]') as HTMLElement
        ).getBoundingClientRect();
        expect(inner.top).toBeGreaterThanOrEqual(bar.top - 4);
        expect(inner.bottom).toBeLessThanOrEqual(bar.bottom + 4);
      }
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
        window.innerWidth,
      );
      expect(await axeViolations()).toEqual([]);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

// A clock and frames that only move when the test says so.
function stillClock() {
  let now = 0;
  let waiting = new Map<number, FrameRequestCallback>();
  let ids = 0;
  const spies = [
    vi.spyOn(performance, 'now').mockImplementation(() => now),
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((run) => {
      waiting.set(++ids, run);
      return ids;
    }),
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      waiting.delete(id);
    }),
  ];
  return {
    advance(ms: number) {
      now += ms;
      const due = waiting;
      waiting = new Map();
      for (const run of due.values()) run(now);
      flushSync();
    },
    restore: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

// The number and bar width each of the four charts draws this frame.
const drawn = () => {
  const read = (row: string, count: string) => {
    const el = document.querySelector<HTMLElement>(row);
    const counter = el?.querySelector<HTMLElement>(`${count} .count-up`);
    return {
      step: counter?.dataset.step ?? counter?.textContent?.trim(),
      width: Number.parseFloat(
        el?.querySelector<HTMLElement>('[data-chart-bar]')?.style.width ?? '',
      ),
    };
  };
  return {
    ci: read('[data-ci-status="success"]', '.ci-count'),
    prAge: read('#pr-age-chart [data-age-bucket="lt1"]', '.age-count'),
    issueAge: read('#issue-age-chart [data-age-bucket="lt1"]', '.age-count'),
    prRank: read('#repo-pr-ranking .rank-row', '.rank-count'),
    issueRank: read('#repo-issue-ranking .rank-row', '.rank-count'),
  };
};

const many = (count: number) =>
  Array.from({ length: count }, (_, i) => pull('foundry', i + 1));

const chartsByTab = [
  ['pull-requests', ['ci', 'prAge', 'prRank']],
  ['issues', ['issueAge', 'issueRank']],
] as const;

test.each(chartsByTab)(
  'the %s charts draw together over 450ms and keep their width',
  async (tab, charts) => {
    const clock = stillClock();
    try {
      await open({ tab, pullRequests: many(8), issues: many(8) });
      await expect.poll(() => drawn()[charts[0]].step).toBe('0');
      const counters = () => all('.ci-count, .age-count, .rank-count');
      const widths = () =>
        counters().map((el) => el.getBoundingClientRect().width);
      const first = widths();
      for (const chart of charts) expect(drawn()[chart].width, chart).toBe(0);

      clock.advance(440);
      for (const chart of charts)
        expect(drawn()[chart].width, chart).toBeLessThan(100);
      clock.advance(10);
      for (const chart of charts)
        expect(drawn()[chart], chart).toEqual({ step: '8', width: 100 });
      expect(widths()).toEqual(first);
    } finally {
      clock.restore();
    }
  },
);

test('a filter change takes 300ms, and a live update switches the numbers at once', async () => {
  const clock = stillClock();
  try {
    const mine = { ...pull('foundry', 9), title: 'Keep me' };
    const red = many(3).map((item) => ({ ...item, ci: 'failure' }));
    await open({ tab: 'pull-requests', pullRequests: [...red, mine] });
    await expect.poll(() => drawn().ci.step).toBe('0');
    clock.advance(450);

    await page.getByLabelText('Filter by title').fill('Keep');
    // Enter filters without the typing pause (#8710).
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => drawn().prRank.step).toBe('4');
    clock.advance(290);
    expect(drawn().ci.width).toBeLessThan(100);
    clock.advance(10);
    expect(drawn().ci).toEqual({ step: '1', width: 100 });
    expect(drawn().prRank.step).toBe('1');

    settleDashboardRead({
      generatedAt: new Date().toISOString(),
      forges: [],
      pullRequests: [mine, { ...mine, number: 10, ci: 'failure' }],
      issues: [],
      repos: [],
      firstRefreshDone: true,
    } as never);
    flushSync();
    // The bar is still on its way; the number is not.
    expect(drawn().ci).toEqual({ step: '1', width: 100 });
    expect(drawn().prRank.step).toBe('2');
    clock.advance(300);
    expect(drawn().ci).toEqual({ step: '1', width: 50 });
    // The picks outlive the page, so take this one back for the next test.
    await page.getByLabelText('Filter by title').fill('');
  } finally {
    clock.restore();
  }
});

test.each(chartsByTab)(
  'with reduced motion the %s charts show their final values at once',
  async (tab, charts) => {
    const motion = (value: 'reduce' | 'no-preference') =>
      cdp().send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value }],
      });
    await motion('reduce');
    try {
      await open({ tab, pullRequests: many(2), issues: many(2) });
      await expect.poll(() => drawn()[charts[0]].step).toBe('2');
      for (const chart of charts)
        expect(drawn()[chart], chart).toEqual({ step: '2', width: 100 });
      expect(document.querySelectorAll('.counting').length).toBe(0);
    } finally {
      await motion('no-preference');
    }
  },
);

// ---- Empty buckets (#8352) ----

const countOf = (row: HTMLElement) =>
  row.querySelector<HTMLElement>('.age-count, .ci-count') as HTMLElement;
const fillOf = (row: HTMLElement) =>
  row.querySelector<HTMLElement>('[data-chart-bar]') as HTMLElement;

test('an empty age bucket stays in its slot with a muted 0 and no bar', async () => {
  await openAged();
  const empty = ageRow('30plus');
  const full = ageRow('lt1');

  expect(all('#pr-age-chart [data-chart-row]').length).toBe(5);
  expect(countOf(empty).textContent?.trim()).toBe('0');
  expect(getComputedStyle(countOf(empty)).color).not.toBe(
    getComputedStyle(countOf(full)).color,
  );
  // A sliver would read as a small count.
  await expect.poll(() => fillOf(empty).getBoundingClientRect().width).toBe(0);
  expect(fillOf(full).getBoundingClientRect().width).toBeGreaterThan(0);
  // The row is the hit area, as tall as any other.
  expect(empty.getBoundingClientRect().height).toBe(
    full.getBoundingClientRect().height,
  );
});

test('an empty age bucket opens its label on hover and on the keyboard, and names its 0', async () => {
  await openAged();
  const empty = ageRow('30plus');
  expect(empty.getAttribute('aria-label')).toBe('30+ days: 0 of 8 · 0%');

  await userEvent.hover(empty);
  await expect.poll(shownLabels).toEqual(['0 of 8 · 0%']);
  await expect.poll(() => barOpacity('lt1')).toBe('0.4');
  await pointerAway();
  await expect.poll(shownLabels).toEqual([]);

  ageRow('lt1').focus();
  await userEvent.keyboard('{End}');
  expect(document.activeElement).toBe(empty);
  await expect.poll(shownLabels).toEqual(['0 of 8 · 0%']);
  expect(await axeViolations()).toEqual([]);
});

test('an empty CI status row and an empty Time to close row keep their slot and a muted 0', async () => {
  await open({
    tab: 'pull-requests',
    pullRequests: ciRows,
    issues: [pull('foundry', 9)],
    closed: closedMix,
  });
  await expect.poll(() => all('#ci-status-chart').length).toBe(1);

  const ci = ciRow('queued');
  expect(all('#ci-status-chart [data-chart-row]').length).toBe(6);
  expect(countOf(ci).textContent?.trim()).toBe('0');
  expect(ci.getAttribute('aria-label')).toBe('Queued: 0 of 8 · 0%');
  expect(getComputedStyle(countOf(ci)).color).not.toBe(
    getComputedStyle(countOf(ciRow('success'))).color,
  );
  await expect.poll(() => fillOf(ci).getBoundingClientRect().width).toBe(0);

  await showTab('Issues');
  await expect
    .poll(() => all('#time-to-close-chart [data-chart-row]').length)
    .toBe(5);
  const close = closeRow('3to7');
  expect(close.querySelector('.age-count')?.textContent?.trim()).toBe('0');
  expect(close.getAttribute('aria-label')).toBe('3-7 days: 0 closed, 0%');
  await expect.poll(() => fillOf(close).getBoundingClientRect().width).toBe(0);
  expect(
    getComputedStyle(close.querySelector('.age-count') as Element).color,
  ).not.toBe(
    getComputedStyle(closeRow('lt1').querySelector('.age-count') as Element)
      .color,
  );
  await userEvent.hover(close);
  await expect.poll(shownLabels).toEqual(['75% within 7 days']);
});

// Every count link in a bar reads as a link without hovering, names where it
// goes in its title and its name, and gets heavier on hover (#8356).
test.each([
  ['CI status', () => ciRow('failure').querySelector('a')],
  [
    'Busiest repos',
    () => document.querySelector('#repo-pr-ranking .rank-row a'),
  ],
  [
    'Busiest repos issues',
    () => document.querySelector('#repo-issue-ranking .rank-row a'),
  ],
])(
  'the %s count link is underlined in the link colour, titled, and 44px on a phone',
  async (name_, find) => {
    await open({
      tab: name_ === 'Busiest repos issues' ? 'issues' : 'pull-requests',
      width: 390,
      pullRequests: [pull('foundry', 1, { ci: 'failure' })],
      issues: [{ ...closedIssue(1), closedAt: undefined }],
    });
    await expect.poll(() => find()).not.toBeNull();
    const link = find() as HTMLAnchorElement;
    const style = getComputedStyle(link);
    const rest = parseFloat(style.textDecorationThickness);
    expect(style.textDecorationLine).toBe('underline');
    const probe = document.createElement('span');
    probe.style.color = 'var(--accent-text)';
    document.body.append(probe);
    expect(style.color).toBe(getComputedStyle(probe).color);
    probe.remove();
    const name = link.getAttribute('aria-label') ?? '';
    expect(name).toMatch(/, open the (Pull requests|Issues) list$/);
    expect(link.getAttribute('title')).toBe(name);
    expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await userEvent.hover(link);
    await expect
      .poll(() => parseFloat(getComputedStyle(link).textDecorationThickness))
      .toBeGreaterThan(rest);
    expect(await axeViolations()).toEqual([]);
  },
);

test("each forge pill carries its forge's mark", async () => {
  registerForgeCapabilities([
    { forge: 'foundry', capabilities: { brandMark: 'forgejo' } },
    { forge: 'citadel', capabilities: { brandMark: 'github' } },
  ] as never);
  await open({ pullRequests: [pull('foundry', 1), pull('citadel', 2)] });

  await expect
    .poll(() =>
      all('[aria-labelledby="insights-forge-label"] svg.forge-mark')
        .map((m) => m.getAttribute('data-mark'))
        .sort(),
    )
    .toEqual(['forgejo', 'github']);
});

test("each API rate limits heading leads with its forge's mark (#8510)", async () => {
  teachShippedForges();
  await open({
    tab: 'api-limits',
    forges: [
      { forge: 'github', reachable: true, rateLimits: [] },
      { forge: 'forgejo', reachable: true, rateLimits: [] },
    ],
  });

  await expect.poll(() => all('.rate-limit-forge-name').length).toBe(2);
  for (const heading of all('.rate-limit-forge-name')) {
    expect(
      heading.querySelector('svg.forge-mark')?.getAttribute('aria-hidden'),
    ).toBe('true');
  }
  expect(await axeViolations()).toEqual([]);
});

// ---- GitHub Actions allowance (#8764) ----
const serveAllowance = (answer: object[] | 'fails') => {
  window.fetch = ((input: RequestInfo | URL) =>
    Promise.resolve(
      String(input) === '/api/v1/actions-allowance' && answer !== 'fails'
        ? Response.json({ month: '2026-12', accounts: answer })
        : new Response('{}', { status: 500 }),
    )) as unknown as typeof fetch;
};
const leftOf = (account: string, remainingUsd: number) => ({
  account,
  status: 'ok',
  includedUsd: 12,
  usedUsd: 12 - remainingUsd,
  remainingUsd,
  usedMinutes: 1240,
});
const allowanceCard = () =>
  all('.tabpanel .card').find((c) =>
    c.textContent?.includes('GitHub Actions allowance'),
  );
const allowanceItem = (account: string) =>
  all('.tabpanel .allowance li').find(
    (li) => li.querySelector('.account')?.textContent === account,
  ) as HTMLElement;
const everyState = [
  leftOf('demo-good', 4.56),
  leftOf('demo-low', 1.68),
  leftOf('demo-last', 0.36),
  leftOf('demo-out', 0),
  {
    account: 'demo-noplan',
    status: 'plan_unknown',
    planReason: 'not_allowed',
    usedUsd: 7.44,
    usedMinutes: 1240,
  },
  { account: 'demo-refused', status: 'not_allowed' },
  { account: 'demo-owner', status: 'not_allowed', approvalNeeded: true },
  { account: 'demo-old', status: 'older_billing' },
  { account: 'demo-quiet', status: 'no_answer' },
  { account: 'demo-user', status: 'personal_account' },
];

// The card reads the capability, never the forge's name.
const allowanceForge = {
  ...forgeRow('foundry'),
  capabilities: { actionsAllowance: true },
};

async function openAllowance(
  answer: object[] | 'fails',
  { width = 1280 } = {},
) {
  serveAllowance(answer);
  await open({ tab: 'api-limits', forges: [allowanceForge], width });
  // Past the placeholder: the card is no longer being read.
  await expect
    .poll(() => document.querySelector('.tabpanel .card[aria-busy="true"]'))
    .toBeNull();
}

test('the allowance card shows what is left for each account, with a bar', async () => {
  await openAllowance(everyState);
  await expect.poll(() => allowanceCard()).toBeTruthy();

  const fill = (account: string) =>
    allowanceItem(account).querySelector('.fill') as HTMLElement;
  expect(allowanceItem('demo-good').textContent).toContain(
    '$4.56 of $12.00 left',
  );
  expect(allowanceItem('demo-good').textContent).toContain(
    '1,240 minutes used this month',
  );
  expect(fill('demo-good').classList).toContain('good');
  expect(fill('demo-low').classList).toContain('warning');
  expect(fill('demo-last').classList).toContain('critical');
  expect(allowanceItem('demo-out').classList).toContain('exhausted');
  expect(allowanceItem('demo-out').textContent).toContain('Used up,');
  expect(allowanceItem('demo-out').textContent).toContain(
    '$0.00 of $12.00 left',
  );
});

// The usage report can't tell them apart, so the card owns up (#9034).
test('the allowance card says its figures include Dependabot runs', async () => {
  await openAllowance([leftOf('demo-good', 4.56)]);
  await expect.poll(() => allowanceCard()).toBeTruthy();
  expect(allowanceCard()?.textContent?.replace(/\s+/g, ' ')).toContain(
    "Dependabot's free runs are counted as used too, so you may have more left than shown.",
  );
});

test('the allowance card says why a figure is missing, never zero', async () => {
  await openAllowance(everyState);
  await expect.poll(() => allowanceCard()).toBeTruthy();

  const link = (account: string) =>
    allowanceItem(account).querySelector('a')?.getAttribute('href');
  expect(allowanceItem('demo-noplan').textContent).toContain('$7.44 used');
  for (const account of [
    'demo-noplan',
    'demo-refused',
    'demo-old',
    'demo-quiet',
    'demo-user',
  ]) {
    expect(allowanceItem(account).querySelector('.bar')).toBeNull();
    expect(allowanceItem(account).textContent).not.toContain('$0.00');
  }
  expect(link('demo-noplan')).toBe('/settings.html#connections');
  expect(link('demo-refused')).toBe('/settings.html#connections');
  expect(allowanceItem('demo-user').textContent).toContain(
    'Unavailable. GitHub only shows this for a personal account when that account is linked.',
  );
  expect(link('demo-user')).toBe('/account.html#linked-accounts');
  expect(allowanceItem('demo-owner').textContent).toContain(
    "Authorize the GitHub App's new permission",
  );
  expect(link('demo-owner')).toBe('/account.html#linked-accounts');
  expect(link('demo-old')).toBeUndefined();
  expect(link('demo-quiet')).toBeUndefined();
});

test('with no GitHub account to report, there is no allowance card', async () => {
  const asked = vi.fn();
  serveAllowance([]);
  const serve = window.fetch;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    asked(String(input));
    return serve(input, init);
  }) as typeof fetch;
  await open({ tab: 'api-limits', forges: [forgeRow('forgejo')] });
  await expect
    .poll(() => asked.mock.calls.flat())
    .toContain('/api/v1/actions-allowance');
  await new Promise((done) => setTimeout(done, 50));

  expect(headings()).toEqual(['API rate limits']);
});

test('a read that never answered draws no allowance card', async () => {
  await openAllowance('fails');
  await new Promise((done) => setTimeout(done, 50));

  expect(headings()).toEqual(['API rate limits']);
});

test('a later read that fails keeps the earlier figures', async () => {
  await openAllowance([leftOf('demo-good', 4.56)]);
  await expect.poll(() => allowanceCard()).toBeTruthy();

  const failing = vi.fn(() =>
    Promise.resolve(new Response('{}', { status: 500 })),
  );
  window.fetch = failing as unknown as typeof fetch;
  settleDashboardRead({
    generatedAt: new Date(Date.now() + 60_000).toISOString(),
    forges: [allowanceForge],
    pullRequests: [],
    issues: [],
    repos: [],
    firstRefreshDone: true,
  } as never);
  await expect.poll(() => failing.mock.calls.length).toBeGreaterThan(0);
  await new Promise((done) => setTimeout(done, 50));

  expect(allowanceItem('demo-good').textContent).toContain(
    '$4.56 of $12.00 left',
  );
});

test.each([
  [390, 'light', 1],
  [768, 'dark', 2],
  [1280, 'light', 2],
] as const)(
  'the allowance card fits and is clean in axe at %ipx in %s',
  async (width, theme, columns) => {
    document.documentElement.dataset.theme = theme;
    try {
      await openAllowance(everyState, { width });
      await expect.poll(() => allowanceCard()).toBeTruthy();
      const list = document.querySelector('.allowance') as HTMLElement;
      expect(
        getComputedStyle(list).gridTemplateColumns.split(' '),
      ).toHaveLength(columns);
      expect(noOverflow()).toBe(true);
      expect(await axeViolations()).toEqual([]);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

// ---- The allowance while it is read (#8986) ----

const skeletonIn = (root?: Element) =>
  root?.querySelector<HTMLElement>('[data-testid="list-skeleton"]');
const allowanceStatus = () =>
  all('.tabpanel [role="status"]')
    .map((el) => el.textContent?.trim())
    .find((t) => t?.includes('Actions allowance'));

// Holds the allowance read until the returned function answers it.
function holdAllowance() {
  let answer!: (accounts: object[] | 'fails') => void;
  const gate = new Promise<object[] | 'fails'>((resolve) => {
    answer = resolve;
  });
  window.fetch = (async (input: RequestInfo | URL) => {
    if (String(input) !== '/api/v1/actions-allowance')
      return new Response('{}', { status: 404 });
    const got = await gate;
    return got === 'fails'
      ? new Response('{}', { status: 500 })
      : Response.json({ month: '2026-12', accounts: got });
  }) as typeof fetch;
  return answer;
}

test('while the allowance is read its card holds a placeholder and says so', async () => {
  holdAllowance();
  await open({ tab: 'api-limits', forges: [allowanceForge] });
  await expect.poll(allowanceCard).toBeTruthy();
  const card = allowanceCard() as HTMLElement;
  expect(card.querySelector('h2')?.textContent).toBe(
    'GitHub Actions allowance',
  );
  expect(card.getAttribute('aria-busy')).toBe('true');
  await expect
    .poll(allowanceStatus)
    .toBe('Loading the GitHub Actions allowance…');
  await expect.poll(() => getComputedStyle(card).visibility).toBe('visible');
  expect(skeletonIn(card)).toBeTruthy();
  expect(await axeViolations()).toEqual([]);
});

test('nothing of the placeholder is painted or said within 200 ms', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  holdAllowance();
  await open({ tab: 'api-limits', forges: [allowanceForge] });
  flushSync();
  const card = allowanceCard() as HTMLElement;
  // The paint waits in CSS, which fake timers do not move.
  expect(getComputedStyle(card).animationDelay).toBe('0.2s');
  expect(getComputedStyle(card).visibility).toBe('hidden');
  expect(allowanceStatus()).toBeUndefined();
  vi.advanceTimersByTime(200);
  flushSync();
  expect(allowanceStatus()).toBe('Loading the GitHub Actions allowance…');
});

test.each([
  ['no account', []],
  ['a failed read', 'fails'],
] as const)('%s leaves no card behind the placeholder', async (_, got) => {
  const answer = holdAllowance();
  await open({ tab: 'api-limits', forges: [allowanceForge] });
  await expect.poll(allowanceCard).toBeTruthy();
  answer(got as object[] | 'fails');
  await expect.poll(allowanceCard).toBeUndefined();
});

test('the figures replace the placeholder', async () => {
  const answer = holdAllowance();
  await open({ tab: 'api-limits', forges: [allowanceForge] });
  await expect.poll(allowanceCard).toBeTruthy();
  answer([leftOf('demo-good', 4.56)]);
  await expect.poll(() => allowanceItem('demo-good')).toBeTruthy();
  const card = allowanceCard() as HTMLElement;
  expect(card.getAttribute('aria-busy')).toBeNull();
  expect(skeletonIn(card)).toBeFalsy();
  expect(allowanceStatus()).toBeUndefined();
});

test('a board where no forge has an allowance draws no placeholder', async () => {
  holdAllowance();
  await open({ tab: 'api-limits', forges: [forgeRow('foundry')] });
  expect(allowanceCard()).toBeUndefined();
});
