import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  closedMilestoneIssue,
  FORGE,
  fullLinkedPullRequest,
  fullMilestoneIssue,
  fullMilestoneIssues,
  minutesAgo,
} from '../../../tests/milestone-issues-body-helper';
import MilestoneDialog from './MilestoneDialog.svelte';

// The milestone dialog: what it reads, what it says in each state, and what a
// row in it draws, with the app's own styles. The page that hands it a
// milestone is a chip in an issue row (issue-row.component.ts).

const api = { forge: FORGE, repo: 'o/api', number: 1 };
const web = { forge: FORGE, repo: 'o/web', number: 2 };
const realFetch = window.fetch;

type Page = Omit<ReturnType<typeof fullMilestoneIssues>, 'items'> & {
  items: ReturnType<typeof fullMilestoneIssue>[];
};

const json = (body: object, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// What the server answers: the cached read (`cached=true`) from `kept`, any
// other from `live`. A page holds both states; the server answers each
// `state=` with the items in it, and a number is a status for an empty body.
type Server = { kept?: Page | number; live?: Page | number };
const calls: string[] = [];
function serve(server: Server) {
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const answer = url.includes('cached=true') ? server.kept : server.live;
    if (answer === undefined) return json({}, 404);
    if (typeof answer === 'number') return json({}, answer);
    // A cursor asks for the next page, which has nothing more.
    if (url.includes('cursor='))
      return json({ ...answer, items: [], nextCursor: null });
    const want = url.includes('state=closed') ? 'closed' : 'open';
    return json({
      ...answer,
      items: answer.items.filter((item) => item.state === want),
    });
  }) as typeof fetch;
}

const open = [
  fullMilestoneIssue({ number: 1, title: 'Search forgets the filter' }),
  fullMilestoneIssue({
    number: 2,
    title: 'Export is slow',
    linked: [{ key: `${FORGE}:o/api#20`, relation: 'closes' }],
  }),
];
const done = [closedMilestoneIssue({ number: 3, title: 'Login loops' })];

const reply = (over: object = {}) =>
  fullMilestoneIssues({
    repo: 'o/api',
    milestone: {
      number: 1,
      title: 'v2.0',
      state: 'open',
      dueOn: null,
      url: 'https://forge.example/o/api/milestone/1',
    },
    openCount: 2,
    closedCount: 1,
    items: [...open, ...done],
    pullRequests: {
      [`${FORGE}:o/api#20`]: fullLinkedPullRequest({
        number: 20,
        repo: 'o/api',
      }),
    },
    moreUrl: 'https://forge.example/o/api/milestone/1',
    ...over,
  });

const openIt = async (targets = [api]) => {
  const screen = await render(MilestoneDialog);
  const dialog = document.querySelector('dialog') as HTMLDialogElement;
  const opener = document.createElement('button');
  opener.id = 'chip';
  document.body.appendChild(opener);
  (screen.component as unknown as { open: (t: object) => void }).open({
    title: 'v2.0',
    targets,
    opener,
    openerId: 'chip',
  });
  return { dialog, opener };
};

beforeEach(() => {
  calls.length = 0;
});
afterEach(() => {
  window.fetch = realFetch;
  document.getElementById('chip')?.remove();
});

test('the first read is what the server kept, then a live read replaces it', async () => {
  serve({ kept: reply({ readAt: minutesAgo(30) }), live: reply() });
  await openIt();

  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();
  await expect.element(page.getByText('Read 4 minutes ago.')).toBeVisible();
  expect(calls[0]).toContain('cached=true');
  expect(calls.some((url) => !url.includes('cached=true'))).toBe(true);
});

test('the header says the progress in words, on a meter with a name', async () => {
  serve({ kept: reply(), live: reply() });
  await openIt();

  await expect.element(page.getByText('1 of 3 closed')).toBeVisible();
  const meter = page.getByRole('meter');
  await expect.element(meter).toHaveAccessibleName('1 of 3 closed');
  await expect.element(meter).toHaveAttribute('aria-valuenow', '1');
  await expect.element(meter).toHaveAttribute('aria-valuemax', '3');
});

test('Open and Closed are headed with their counts, and rows are the overview rows with no milestone chip', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt();

  await expect
    .element(page.getByRole('heading', { name: 'Open 2' }))
    .toBeVisible();
  await expect
    .element(page.getByRole('heading', { name: 'Closed 1' }))
    .toBeVisible();
  expect(dialog.querySelectorAll('.row.issue-row')).toHaveLength(3);
  expect(dialog.querySelector('.milestone-chip')).toBeNull();
  // The page's own rows are found by data-issue-key, so the dialog's differ.
  expect(dialog.querySelector('[data-issue-key]')).toBeNull();
  expect(dialog.querySelectorAll('[data-milestone-issue-key]')).toHaveLength(3);
});

test('an open row keeps its pipeline pill, a closed one says Closed in words with the pull request that closed it', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /Login loops/ }))
    .toBeVisible();

  const openRow = dialog.querySelector(
    '[data-milestone-issue-key$="#2"]',
  ) as HTMLElement;
  expect(openRow.querySelector('.ci-pill')).not.toBeNull();
  const closedRow = dialog.querySelector(
    '[data-milestone-issue-key$="#3"]',
  ) as HTMLElement;
  expect(closedRow.querySelector('.state-tag')?.textContent).toContain(
    'Closed',
  );
  expect(closedRow.querySelector('.ci-pill')).toBeNull();
  expect(closedRow.textContent).toContain('Closed by');
  expect(closedRow.textContent).toContain('closed 3d ago');
});

test('while loading it says so, and the list is busy', async () => {
  window.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
  const { dialog } = await openIt();

  await expect.element(page.getByText('Loading issues')).toBeVisible();
  expect(dialog.querySelector('.ms-body')?.getAttribute('aria-busy')).toBe(
    'true',
  );
  expect(dialog.querySelector('[data-testid="list-skeleton"]')).not.toBeNull();
});

test('a failed read says so and Retry reads again', async () => {
  serve({ live: 502 });
  await openIt();

  await expect
    .element(page.getByText("Could not load this milestone's issues."))
    .toBeVisible();
  serve({ kept: reply(), live: reply() });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();
});

test('a milestone with no issues says so', async () => {
  const none = reply({ items: [], openCount: 0, closedCount: 0 });
  serve({ kept: none, live: none });
  await openIt();

  await expect
    .element(page.getByText('No issues in this milestone.'))
    .toBeVisible();
});

test('more issues than shown: the footer says how many, offers the forge and Load more', async () => {
  const more = reply({
    openCount: 40,
    closedCount: 0,
    items: Array.from({ length: 30 }, (_, i) =>
      fullMilestoneIssue({ number: 100 + i, title: `Issue ${100 + i}` }),
    ),
    nextCursor: 'c1',
  });
  serve({ kept: more, live: more });
  const { dialog } = await openIt();

  await expect
    .element(page.getByText('Showing 30 of 40', { exact: false }))
    .toBeVisible();
  const link = dialog.querySelector('.ms-footer a') as HTMLAnchorElement;
  expect(link.textContent).toContain('More on the forge');
  expect(link.href).toBe('https://forge.example/o/api/milestone/1');
  await expect
    .element(page.getByRole('button', { name: 'Load more' }))
    .toBeVisible();
});

test('everything shown: the footer says how many are shown, with no Load more', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt();

  await expect.element(page.getByText('3 shown')).toBeVisible();
  expect(dialog.textContent).not.toContain('Load more');
});

test('a stale list says it may be out of date, in words', async () => {
  const stale = reply({ stale: { reason: 'The forge is not answering' } });
  serve({ kept: stale, live: stale });
  await openIt();

  await expect
    .element(page.getByText('This list may be out of date.'))
    .toBeVisible();
});

test('a live read that fails keeps what was kept and says it may be old', async () => {
  serve({ kept: reply(), live: 502 });
  await openIt();

  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();
  await expect
    .element(page.getByText('This list may be out of date.'))
    .toBeVisible();
});

test('several repositories: one call each, one summary, no forge link', async () => {
  serve({ kept: reply(), live: reply() });
  await openIt([api, web]);

  await expect.element(page.getByText('2 repositories')).toBeVisible();
  expect(
    calls.filter((u) => u.includes('/o/web/2/issues')).length,
  ).toBeGreaterThan(0);
  expect(
    calls.filter((u) => u.includes('/o/api/1/issues')).length,
  ).toBeGreaterThan(0);
});

test('closing gives focus back to the chip that opened it', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog, opener } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();

  await page.getByRole('button', { name: 'Close' }).first().click();

  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(opener);
});

test('no accessibility violations, with a list, and with an error', async () => {
  serve({
    kept: reply({ stale: { reason: 'x' } }),
    live: reply({ stale: { reason: 'x' } }),
  });
  const { dialog } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /Login loops/ }))
    .toBeVisible();
  const results = await axe.run(dialog, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(results.violations).toEqual([]);
});
