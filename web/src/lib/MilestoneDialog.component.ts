import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  closedMilestoneIssue,
  FORGE,
  fullLinkedPullRequest,
  fullMilestoneIssue,
  fullMilestoneIssues,
  minutesAgo,
} from '../../../tests/milestone-issues-body-helper';
import { issuesLanded } from './data/issues-landed.js';
import { domSafeId } from './data/pull-key.js';
import { dialogAxe } from './dialog-axe';
import { createRowCells, relativeTime } from './features/rows/index.js';
import { registerForgeCapabilities, resetForgeCapabilities } from './forges';
import { linkedRow } from './linked-pull-requests.js';
import MilestoneDialog from './MilestoneDialog.svelte';
import { rowKeyOf } from './milestone-rows.js';
import { createTitleHover } from './title-hover.js';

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
// `hold` keeps the live read waiting until it is called, to see what the
// dialog draws in between.
type Server = { kept?: Page | number; live?: Page | number };
const calls: string[] = [];
let release: () => void = () => {};
function serve(server: Server, hold = false) {
  const held = hold
    ? new Promise<void>((resolve) => {
        release = resolve;
      })
    : null;
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (held && !url.includes('cached=true')) await held;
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
    // Nothing has been delivered since, unless a test says otherwise.
    current: true,
    ...over,
  });

// What the page hands the dialog to open an issue's or a pull request's
// pop-up; the stand-ins record what they were asked.
const asked = () => ({ onOpenIssue: vi.fn(), onOpenLinked: vi.fn() });

const openIt = async (targets = [api], handlers = asked(), chained = false) => {
  const screen = await render(MilestoneDialog, {
    createRowCells,
    ago: relativeTime,
  });
  const dialog = document.querySelector('dialog') as HTMLDialogElement;
  const opener = document.createElement('button');
  opener.id = 'chip';
  document.body.appendChild(opener);
  const target = {
    title: 'v2.0',
    targets,
    opener: chained ? null : opener,
    openerId: 'chip',
    ...handlers,
  };
  const open = (screen.component as unknown as { open: (t: object) => void })
    .open;
  open(target);
  const reopen = () => open(target);
  return { dialog, opener, reopen, handlers };
};

beforeEach(() => {
  calls.length = 0;
});
afterEach(() => {
  window.fetch = realFetch;
  resetForgeCapabilities();
  for (const id of ['chip', 'title-filter', 'filters-button', 'bar']) {
    document.getElementById(id)?.remove();
  }
});

test('a kept read the server cannot vouch for is drawn, then replaced by the live one', async () => {
  const added = fullMilestoneIssue({ number: 4, title: 'Added since' });
  serve(
    {
      kept: reply({ current: false }),
      live: reply({ openCount: 3, items: [...open, added, ...done] }),
    },
    true,
  );
  await openIt();

  await expect.element(page.getByText('1 of 3 closed')).toBeVisible();
  release();
  await expect
    .element(page.getByRole('button', { name: /Added since/ }))
    .toBeVisible();
  await expect.element(page.getByText('1 of 4 closed')).toBeVisible();
});

test('a current cached answer is the whole read: drawn as kept, with no second read', async () => {
  serve({ kept: reply({ readAt: minutesAgo(30) }), live: reply() });
  await openIt();

  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();
  await expect.element(page.getByText('Read 30 minutes ago.')).toBeVisible();
  await expect.element(page.getByText('1 of 3 closed')).toBeVisible();
  expect(calls).toHaveLength(2); // the open group, then the closed one
  expect(calls.every((url) => url.includes('cached=true'))).toBe(true);
  expect(document.querySelector('dialog')?.textContent).not.toContain(
    'Loading closed issues',
  );
});

test('nothing kept: the live read follows and draws', async () => {
  serve({ live: reply() });
  await openIt();

  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();
  expect(calls[0]).toContain('cached=true');
  expect(liveCalls().length).toBeGreaterThan(0);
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
    .element(page.getByRole('heading', { name: 'In progress 1' }))
    .toBeVisible();
  await expect
    .element(page.getByRole('heading', { name: 'Open 1' }))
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
  await userEvent.click(page.getByRole('button', { name: 'Closed 1' }));
  await expect
    .element(page.getByRole('button', { name: /Login loops/ }))
    .toBeVisible();

  const openRow = dialog.querySelector(
    '[data-milestone-issue-key$="#2"]',
  ) as HTMLElement;
  expect(openRow.querySelector('.ci-glyph')).not.toBeNull();
  const closedRow = dialog.querySelector(
    '[data-milestone-issue-key$="#3"]',
  ) as HTMLElement;
  expect(closedRow.querySelector('.state-tag')).toBeNull();
  expect(closedRow.querySelectorAll('.state-icon')).toHaveLength(1);
  expect(closedRow.querySelector('.ci-glyph')).toBeNull();
  expect(closedRow.textContent).toContain('Closed by');
  expect(closedRow.textContent).toContain('closed 3d ago');
});

// A pull request that only references the issue ("Part of #N") still means
// the issue is being worked on, and its pipeline shows on the linked row.
const referencing = (ci: string, checks: object, current = true) =>
  reply({
    current,
    openCount: 1,
    closedCount: 0,
    items: [
      fullMilestoneIssue({
        number: 5,
        title: 'Slice one of the rewrite',
        linked: [{ key: `${FORGE}:o/api#30`, relation: 'references' }],
      }),
    ],
    pullRequests: {
      [`${FORGE}:o/api#30`]: fullLinkedPullRequest({
        number: 30,
        repo: 'o/api',
        ci,
        checks: {
          passed: 0,
          running: 0,
          waiting: 0,
          failed: 0,
          skipped: 0,
          unknown: 0,
          ...checks,
        },
      }),
    },
  });

const rowOf = (dialog: HTMLElement, n: number) =>
  dialog.querySelector(`[data-milestone-issue-key$="#${n}"]`) as HTMLElement;

test('an issue whose pull request references it with a running pipeline is In progress, with the running pill on that row', async () => {
  serve({
    kept: referencing('pending', { running: 1, passed: 2 }),
    live: referencing('pending', { running: 1, passed: 2 }),
  });
  const { dialog } = await openIt();

  await expect
    .element(page.getByRole('heading', { name: 'In progress 1' }))
    .toBeVisible();
  const under = (id: string) =>
    [
      ...(dialog
        .querySelector(`#${id}`)
        ?.parentElement?.querySelectorAll('[data-milestone-issue-key]') ?? []),
    ].map((row) => row.getAttribute('data-milestone-issue-key')?.slice(-2));
  expect(under('ms-progress-heading')).toEqual(['#5']);
  expect(under('ms-open-heading')).toEqual([]);

  const pill = rowOf(dialog, 5).querySelector('.ci-glyph') as HTMLElement;
  expect(pill).not.toBeNull();
  expect(pill.classList.contains('pending')).toBe(true);
  expect(pill.textContent).toContain('Running');
});

test('the running pill on a referencing pull request turns into its result when the live read lands, with no reload', async () => {
  serve(
    {
      kept: referencing('pending', { running: 1, passed: 2 }, false),
      live: referencing('success', { passed: 3 }),
    },
    true,
  );
  const { dialog } = await openIt();
  await expect
    .element(page.getByRole('heading', { name: 'In progress 1' }))
    .toBeVisible();
  expect(rowOf(dialog, 5).querySelector('.ci-glyph.pending')).not.toBeNull();

  release();
  await expect
    .poll(() => rowOf(dialog, 5).querySelector('.ci-glyph.success'))
    .not.toBeNull();
  const pill = rowOf(dialog, 5).querySelector('.ci-glyph') as HTMLElement;
  expect(pill.classList.contains('pending')).toBe(false);
  expect(pill.textContent).toContain('Passed');
});

test('issues with a pull request are in a first section, and none draws no section', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt();
  await expect
    .element(page.getByRole('heading', { name: 'In progress 1' }))
    .toBeVisible();
  const headings = [...dialog.querySelectorAll('section:not([hidden]) h3')];
  expect(headings.map((h) => h.id)).toEqual([
    'ms-progress-heading',
    'ms-open-heading',
    'ms-closed-heading',
  ]);
  const under = (id: string) =>
    [
      ...(dialog
        .querySelector(`#${id}`)
        ?.parentElement?.querySelectorAll('[data-milestone-issue-key]') ?? []),
    ].map((row) => row.getAttribute('data-milestone-issue-key')?.slice(-2));
  expect(under('ms-progress-heading')).toEqual(['#2']);
  expect(under('ms-open-heading')).toEqual(['#1']);
});

test('with no issue in progress there is no section for it', async () => {
  const none = reply({ items: [open[0], ...done], openCount: 1 });
  serve({ kept: none, live: none });
  const { dialog } = await openIt();
  await expect
    .element(page.getByRole('heading', { name: 'Open 1' }))
    .toBeVisible();
  expect(
    dialog.querySelector('#ms-progress-heading')?.closest('section')?.hidden,
  ).toBe(true);
});

test('while more open issues wait, the section count says at least', async () => {
  // A full first page, so the next one is left for Show more.
  const many = Array.from({ length: 30 }, (_, i) =>
    i === 1 ? open[1] : fullMilestoneIssue({ number: 100 + i }),
  );
  const cut = reply({ items: many, openCount: 40, nextCursor: 'next' });
  serve({ kept: cut, live: cut });
  await openIt();
  await expect
    .element(page.getByRole('heading', { name: 'In progress 1+' }))
    .toBeVisible();
  await expect
    .element(page.getByRole('heading', { name: 'Open 39' }))
    .toBeVisible();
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

test('a live read that fails the way a restart does retries and says Updating, not an error', async () => {
  let live = 0;
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('cached=true')) return json({}, 404);
    live++;
    if (live === 1) return json({}, 503);
    const want = url.includes('state=closed') ? 'closed' : 'open';
    const body: Page = reply();
    return json({
      ...body,
      items: body.items.filter((item) => item.state === want),
    });
  }) as typeof fetch;
  await openIt();

  await expect
    .element(page.getByText('Updating. Back in a moment.'))
    .toBeVisible();
  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();
  expect(document.body.textContent).not.toContain('Could not load');
  expect(document.body.textContent).not.toContain('Updating. Back');
});

test('closing the page mid-wait stops the retries', async () => {
  let calls503 = 0;
  window.fetch = (async () => {
    calls503++;
    return json({}, 503);
  }) as unknown as typeof fetch;
  const screen = await render(MilestoneDialog, {
    createRowCells,
    ago: relativeTime,
  });
  (screen.component as unknown as { open: (t: object) => void }).open({
    title: 'v2.0',
    targets: [api],
    opener: null,
    openerId: 'chip',
    ...asked(),
  });
  await expect
    .element(page.getByText('Updating. Back in a moment.'))
    .toBeVisible();
  screen.unmount();
  const seen = calls503;
  await new Promise((resolve) => setTimeout(resolve, 3000));
  expect(calls503).toBe(seen);
});

test('a failed read says so and Retry reads again', async () => {
  serve({ live: 500 });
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

test('more issues than shown: the end of the list says how many, offers the forge and Show more', async () => {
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
    .element(page.getByText('30 of 40 shown', { exact: false }))
    .toBeVisible();
  const link = dialog.querySelector('.ms-end a') as HTMLAnchorElement;
  expect(link.textContent).toContain('More on the forge');
  expect(link.href).toBe('https://forge.example/o/api/milestone/1');
  await expect
    .element(page.getByRole('button', { name: /^Show \d+ more$/ }))
    .toBeVisible();
});

test('everything shown: the end of the list says how many are shown, with no Show more', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt();

  await expect.element(page.getByText('3 shown')).toBeVisible();
  expect(dialog.textContent).not.toMatch(/Show \d+ more/);
});

// Answers a request carrying a cursor with `answer`, and the rest as serve() does.
function answerCursorWith(answer: () => Response) {
  const live = window.fetch;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (!String(input).includes('cursor=')) return live(input, init);
    calls.push(String(input));
    return Promise.resolve(answer());
  }) as typeof fetch;
}

// Page 1 of a list that has since shifted: 31 were open, two closed, and the
// saved cursor lands past the end.
const shifted = () =>
  reply({
    openCount: 31,
    closedCount: 0,
    items: Array.from({ length: 30 }, (_, i) =>
      fullMilestoneIssue({ number: 100 + i, title: `Issue ${100 + i}` }),
    ),
    nextCursor: 'open:99999.30',
  });

// A guard on the server contract (#6764): the handler test is the red-first
// one. The server answers a cursor past the end with 200, no items and a null
// nextCursor, and the dialog ends its list on that.
test('Show more past a shifted list ends it: the 200 empty page shows no error and no Show more', async () => {
  const first = shifted();
  serve({ kept: first, live: first });
  answerCursorWith(() =>
    json({ ...(first as object), items: [], nextCursor: null }),
  );
  const { dialog } = await openIt();
  await page.getByRole('button', { name: /^Show \d+ more$/ }).click();

  await expect.poll(() => calls.some((u) => u.includes('cursor='))).toBe(true);
  await expect
    .poll(() => /Show \d+ more/.test(dialog.textContent ?? ''))
    .toBe(false);
  expect(dialog.textContent).not.toContain('Could not load more');
  expect(dialog.textContent).not.toContain('Retry');
  expect(dialog.querySelectorAll('[data-milestone-issue-key]')).toHaveLength(
    30,
  );
});

test('Show more answered with a 400 says it could not load more and keeps the button, so the 200 is what ends the list', async () => {
  const first = shifted();
  serve({ kept: first, live: first });
  answerCursorWith(() => json({ error: 'bad cursor' }, 400));
  const { dialog } = await openIt();
  await page.getByRole('button', { name: /^Show \d+ more$/ }).click();

  await expect.poll(() => calls.some((u) => u.includes('cursor='))).toBe(true);
  await expect
    .element(page.getByRole('alert').filter({ hasText: 'Could not load more' }))
    .toBeVisible();
  // The button stays, so Show more is what a person retries with.
  await expect
    .element(page.getByRole('button', { name: /^Show \d+ more$/ }))
    .toBeVisible();
  expect(dialog.textContent).toContain('Could not load more');
});

test('a stale list says it may be out of date, in words', async () => {
  const stale = reply({ stale: { reason: 'The forge is not answering' } });
  serve({ kept: stale, live: stale });
  await openIt();

  await expect
    .element(page.getByText('This list may be out of date.'))
    .toBeVisible();
});

test('several repositories: one call each, one summary, no forge link', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt([api, web]);

  await expect.element(page.getByText('2 repositories')).toBeVisible();
  expect(
    calls.filter((u) => u.includes('/o/web/2/issues')).length,
  ).toBeGreaterThan(0);
  expect(
    calls.filter((u) => u.includes('/o/api/1/issues')).length,
  ).toBeGreaterThan(0);
  await expect.element(page.getByText(/\d+ shown/)).toBeVisible();
  expect(dialog.querySelector('.ms-end a')).toBeNull();
});

test('an open milestone says Open beside the title, a closed one says Closed, and none before the first read', async () => {
  serve({ live: reply(), kept: undefined }, true);
  const { dialog } = await openIt();
  // Nothing is known before the first read: the title alone.
  expect(dialog.querySelector('.ms-state')).toBeNull();
  release();
  await expect
    .element(page.getByText('Open', { exact: true }).first())
    .toBeVisible();
  await vi.waitFor(() =>
    expect(
      dialog.querySelector('.dialog-header-row .ms-state')?.textContent?.trim(),
    ).toBe('Open'),
  );
  expect(dialog.querySelector('.ms-state svg')).not.toBeNull();
});

test('a closed milestone says Closed', async () => {
  serve({
    kept: reply({
      milestone: {
        number: 1,
        title: 'v2.0',
        state: 'closed',
        dueOn: null,
        url: 'https://forge.example/o/api/milestone/1',
      },
    }),
  });
  const { dialog } = await openIt();
  await expect.element(page.getByText('1 of 3 closed')).toBeVisible();
  expect(dialog.querySelector('.ms-state')?.textContent?.trim()).toBe('Closed');
});

const headerLink = (dialog: HTMLElement) =>
  dialog.querySelector<HTMLAnchorElement>('.ms-repos a');
const repoLink = () => page.getByRole('link', { name: /o\/api/ });

test('one repository: the header repository name links to the milestone', async () => {
  serve({ kept: reply() });
  const { dialog } = await openIt();
  await expect.element(repoLink()).toBeVisible();
  expect(headerLink(dialog)?.getAttribute('href')).toBe(
    'https://forge.example/o/api/milestone/1',
  );
});

test('one repository: the header link opens in a new tab', async () => {
  serve({ kept: reply() });
  const { dialog } = await openIt();
  await expect.element(repoLink()).toBeVisible();
  expect(headerLink(dialog)?.target).toBe('_blank');
});

test('one repository: the header link is noopener noreferrer', async () => {
  serve({ kept: reply() });
  const { dialog } = await openIt();
  await expect.element(repoLink()).toBeVisible();
  expect(headerLink(dialog)?.rel).toBe('noopener noreferrer');
});

test('one repository: the end of the list has no Open on button', async () => {
  serve({ kept: reply() });
  const { dialog } = await openIt();
  await expect.element(repoLink()).toBeVisible();
  expect(dialog.textContent).not.toContain('Open on');
});

test('one repository: the header link carries the forge mark', async () => {
  registerForgeCapabilities([
    { forge: FORGE, capabilities: { brandMark: 'forgejo' } },
  ]);
  serve({ kept: reply() });
  const { dialog } = await openIt();
  await expect.element(repoLink()).toBeVisible();
  expect(
    headerLink(dialog)
      ?.querySelector('svg.forge-mark')
      ?.getAttribute('data-mark'),
  ).toBe('forgejo');
});

test('one repository: the header link ends in the external-link arrow', async () => {
  serve({ kept: reply() });
  const { dialog } = await openIt();
  await expect.element(repoLink()).toBeVisible();
  expect(headerLink(dialog)?.querySelector('svg.external-icon')).not.toBeNull();
});

test('several repositories: no Open on button, each repository name links to its milestone', async () => {
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const web = url.includes('/o/web/');
    const answer = reply({
      repo: web ? 'o/web' : 'o/api',
      milestone: {
        number: web ? 2 : 1,
        title: 'v2.0',
        state: 'open',
        dueOn: null,
        url: `https://forge.example/${web ? 'o/web' : 'o/api'}/milestone`,
      },
      items: [],
    });
    return json(answer);
  }) as typeof fetch;
  const { dialog } = await openIt([api, web]);
  await expect
    .element(page.getByRole('link', { name: /o\/web/ }))
    .toBeVisible();
  expect(dialog.textContent).not.toContain('Open on');
  const links = [...dialog.querySelectorAll<HTMLAnchorElement>('.ms-repos a')];
  expect(links.map((a) => a.getAttribute('href'))).toEqual([
    'https://forge.example/o/api/milestone',
    'https://forge.example/o/web/milestone',
  ]);
  expect(links.every((a) => a.target === '_blank')).toBe(true);
});

test('several repositories on different forges: each link carries its own forge mark', async () => {
  registerForgeCapabilities([
    { forge: FORGE, capabilities: { brandMark: 'forgejo' } },
    { forge: 'gh', capabilities: { brandMark: 'github' } },
  ]);
  window.fetch = (async (input: RequestInfo | URL) => {
    const isWeb = String(input).includes('/o/web/');
    return json(
      reply({
        repo: isWeb ? 'o/web' : 'o/api',
        milestone: {
          number: isWeb ? 2 : 1,
          title: 'v2.0',
          state: 'open',
          dueOn: null,
          url: `https://forge.example/${isWeb ? 'o/web' : 'o/api'}/milestone`,
        },
        items: [],
      }),
    );
  }) as typeof fetch;
  const { dialog } = await openIt([api, { ...web, forge: 'gh' }]);
  await expect
    .element(page.getByRole('link', { name: /o\/web/ }))
    .toBeVisible();
  const marks = [...dialog.querySelectorAll('.ms-repos a svg.forge-mark')].map(
    (svg) => svg.getAttribute('data-mark'),
  );
  expect(marks).toEqual(['forgejo', 'github']);
});

const thisYear = new Date().getFullYear();
const about = (over: object, rest: object = {}) =>
  reply({
    ...rest,
    milestone: {
      number: 1,
      title: 'v2.0',
      state: 'closed',
      dueOn: null,
      url: 'https://forge.example/o/api/milestone/1',
      createdAt: `${thisYear}-12-02T12:00:00Z`,
      closedAt: `${thisYear}-12-09T12:00:00Z`,
      ...over,
    },
  });
const LONG = 'Everything the next release needs before it ships. '.repeat(20);
const description = (dialog: Element) =>
  dialog.querySelector<HTMLElement>('.ms-about-text');

test('a long description is cut to three lines, and Show more opens it', async () => {
  serve({ kept: about({ description: LONG }) });
  const { dialog } = await openIt();

  const more = page.getByRole('button', { name: 'Show more' });
  await expect.element(more).toHaveAttribute('aria-expanded', 'false');
  const text = description(dialog) as HTMLElement;
  const lineHeight = Number.parseFloat(getComputedStyle(text).lineHeight);
  expect(text.clientHeight).toBeLessThanOrEqual(Math.ceil(lineHeight * 3));

  await more.click();
  const less = page.getByRole('button', { name: 'Show less' });
  await expect.element(less).toHaveAttribute('aria-expanded', 'true');
  expect(text.clientHeight).toBeGreaterThan(Math.ceil(lineHeight * 3));

  await less.click();
  await expect.element(more).toHaveAttribute('aria-expanded', 'false');
});

test('a description that fits has no Show more', async () => {
  serve({ kept: about({ description: 'Ship it.' }) });
  await openIt();

  await expect.element(page.getByText('Ship it.')).toBeVisible();
  expect(document.querySelector('.ms-about button')).toBeNull();
});

test('Markdown and HTML in a description are shown as text', async () => {
  const raw = '**bold** <img src=x onerror=alert(1)> [a](https://x.example)';
  serve({ kept: about({ description: raw }) });
  const { dialog } = await openIt();

  await expect
    .element(page.getByText('**bold**', { exact: false }))
    .toBeVisible();
  expect(description(dialog)?.textContent).toBe(raw);
  expect(description(dialog)?.children).toHaveLength(0);
});

test('different descriptions across repositories: the first, then how many more', async () => {
  window.fetch = (async (input: RequestInfo | URL) => {
    const web = String(input).includes('/o/web/');
    return json(
      about(
        { description: web ? 'Web work' : 'API work' },
        { repo: web ? 'o/web' : 'o/api', items: [] },
      ),
    );
  }) as typeof fetch;
  await openIt([api, web]);

  await expect.element(page.getByText('API work')).toBeVisible();
  await expect.element(page.getByText('and 1 more, different')).toBeVisible();
});

test('when it was created and closed shows on one line, on a phone too', async () => {
  await page.viewport(390, 900);
  serve({ kept: about({}) });
  const { dialog } = await openIt();

  await expect.element(page.getByText('Created 2 Dec')).toBeVisible();
  await expect.element(page.getByText('Closed 9 Dec')).toBeVisible();
  const parts = [...dialog.querySelectorAll('.ms-dates > *')];
  const middles = parts.map((el) => {
    const box = el.getBoundingClientRect();
    return Math.round((box.top + box.bottom) / 2);
  });
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(1);
  await page.viewport(1280, 900);
});

test('without the description and dates, neither line is drawn', async () => {
  serve({ kept: reply() });
  const { dialog } = await openIt();

  await expect.element(page.getByText('1 of 3 closed')).toBeVisible();
  expect(dialog.querySelector('.ms-about')).toBeNull();
  expect(dialog.querySelector('.ms-dates')).toBeNull();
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
  await userEvent.click(page.getByRole('button', { name: 'Closed 1' }));
  await expect
    .element(page.getByRole('button', { name: /Login loops/ }))
    .toBeVisible();
  const axeFor = dialogAxe(() => dialog);
  expect(
    await axeFor.clean(dialog, ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']),
  ).toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});

test.each([
  ['light', 'open'],
  ['light', 'closed'],
  ['dark', 'open'],
  ['dark', 'closed'],
])(
  'the state pill and the forge link are clean and readable, %s, %s',
  async (scheme, state) => {
    document.documentElement.setAttribute('data-theme', scheme);
    try {
      serve({
        kept: reply({
          milestone: {
            number: 1,
            title: 'v2.0',
            state,
            dueOn: null,
            url: 'https://forge.example/o/api/milestone/1',
          },
        }),
      });
      const { dialog } = await openIt();
      await expect.element(page.getByText('1 of 3 closed')).toBeVisible();
      const axeFor = dialogAxe(() => dialog);
      expect(
        await axeFor.clean(dialog, [
          'wcag2a',
          'wcag2aa',
          'wcag21a',
          'wcag21aa',
        ]),
      ).toEqual([]);
      expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
    } finally {
      document.documentElement.removeAttribute('data-theme');
    }
  },
);

test('closed while a page is being read, the next opening can load more', async () => {
  const many = reply({
    openCount: 40,
    closedCount: 0,
    items: Array.from({ length: 30 }, (_, i) =>
      fullMilestoneIssue({ number: 100 + i, title: `Issue ${100 + i}` }),
    ),
    nextCursor: 'c1',
  });
  serve({ kept: many, live: many });
  const answer = window.fetch;
  let release = () => {};
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes('cursor=')
      ? new Promise<Response>((resolve) => {
          release = () =>
            resolve(json({ ...(many as object), items: [], nextCursor: null }));
        })
      : answer(input, init)) as typeof fetch;
  const { dialog, reopen } = await openIt();
  await page.getByRole('button', { name: /^Show \d+ more$/ }).click();
  await expect
    .element(page.getByRole('button', { name: 'Loading' }))
    .toHaveAttribute('aria-disabled', 'true');

  const shut = new Promise((resolve) =>
    dialog.addEventListener('close', resolve, { once: true }),
  );
  dialog.close();
  await shut;
  release();
  await new Promise((resolve) => setTimeout(resolve));
  window.fetch = answer;
  reopen();

  await expect
    .element(page.getByRole('button', { name: /^Show \d+ more$/ }))
    .not.toHaveAttribute('aria-disabled', 'true');
});

test('open issues all loaded so far are in progress: Open still says how many wait', async () => {
  const busy = Array.from({ length: 30 }, (_, i) =>
    fullMilestoneIssue({
      number: 100 + i,
      linked: [{ key: `${FORGE}:o/api#20`, relation: 'closes' }],
    }),
  );
  const cut = reply({
    items: busy,
    openCount: 40,
    closedCount: 0,
    nextCursor: 'next',
  });
  serve({ kept: cut, live: cut });
  await openIt();
  await expect
    .element(page.getByRole('heading', { name: 'Open 10' }))
    .toBeVisible();
});

test('after Show more, focus goes to the first new row in progress', async () => {
  const first = reply({
    openCount: 32,
    closedCount: 0,
    items: Array.from({ length: 30 }, (_, i) =>
      fullMilestoneIssue({ number: 100 + i }),
    ),
    nextCursor: 'c1',
  });
  const last = reply({
    openCount: 32,
    closedCount: 0,
    items: [
      fullMilestoneIssue({ number: 200 }),
      fullMilestoneIssue({
        number: 201,
        linked: [{ key: `${FORGE}:o/api#20`, relation: 'closes' }],
      }),
    ],
    nextCursor: null,
  });
  serve({ kept: first, live: first });
  const answer = window.fetch;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes('state=closed')
      ? Promise.resolve(
          json({ ...(first as object), items: [], nextCursor: null }),
        )
      : String(input).includes('cursor=')
        ? Promise.resolve(json(last as object))
        : answer(input, init)) as typeof fetch;
  const { dialog } = await openIt();
  const button = page.getByRole('button', { name: /^Show \d+ more$/ });
  await expect.element(button).not.toHaveAttribute('aria-disabled', 'true');
  const el = button.element() as HTMLButtonElement;
  el.focus();
  el.click();
  await expect
    .poll(() =>
      document.activeElement
        ?.closest('[data-milestone-issue-key]')
        ?.getAttribute('data-milestone-issue-key')
        ?.slice(-4),
    )
    .toBe('#201');
  expect(dialog.textContent).not.toMatch(/Show \d+ more/);
});

test('Show more stays in the keyboard path while loading, and focus lands on the first new row when it goes away', async () => {
  const first = reply({
    openCount: 33,
    closedCount: 0,
    items: Array.from({ length: 30 }, (_, i) =>
      fullMilestoneIssue({ number: 100 + i, title: `Issue ${100 + i}` }),
    ),
    nextCursor: 'c1',
  });
  const last = reply({
    openCount: 33,
    closedCount: 0,
    items: [200, 201, 202].map((number) =>
      fullMilestoneIssue({ number, title: `Issue ${number}` }),
    ),
    nextCursor: null,
  });
  serve({ kept: first, live: first });
  const answer = window.fetch;
  const hold: { release: (() => void) | null } = { release: null };
  // The Closed group has nothing, so the last Open page is the end.
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    String(input).includes('state=closed')
      ? Promise.resolve(
          json({ ...(first as object), items: [], nextCursor: null }),
        )
      : String(input).includes('cursor=')
        ? new Promise<Response>((resolve) => {
            hold.release = () => resolve(json(last as object));
          })
        : answer(input, init)) as typeof fetch;
  const { dialog } = await openIt();
  const button = page.getByRole('button', { name: /^Show \d+ more$/ });
  await expect.element(button).not.toHaveAttribute('aria-disabled', 'true');
  const el = button.element() as HTMLButtonElement;
  el.focus();
  el.click();

  const loading = page.getByRole('button', { name: 'Loading' });
  await expect.element(loading).toHaveAttribute('aria-disabled', 'true');
  expect(loading.element()).not.toHaveProperty('disabled', true);
  expect(document.activeElement).toBe(loading.element());

  await expect.poll(() => hold.release).not.toBeNull();
  hold.release?.();
  await expect
    .poll(
      () => dialog.querySelector('[data-testid="ms-announce"]')?.textContent,
    )
    .toBe('3 more loaded, 33 shown');
  expect(dialog.textContent).not.toMatch(/Show \d+ more/);
  const row = dialog.querySelector('[data-milestone-issue-key$="#200"]');
  expect(row).not.toBeNull();
  await expect.poll(() => row?.contains(document.activeElement)).toBe(true);
  const axeFor = dialogAxe(() => dialog);
  expect(await axeFor.clean(dialog, null)).toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});

test('no id is used twice while the dialog is open on an issue the page lists too', async () => {
  serve({ kept: reply(), live: reply() });
  const item = open[1];
  const key = rowKeyOf(item as never);
  const list = document.createElement('div');
  document.body.appendChild(list);
  const cells = createRowCells({
    ago: () => '',
    titleHover: createTitleHover(),
    prefetch: { enter: () => {}, leave: () => {} },
  });
  const linkedPr = fullLinkedPullRequest({ number: 20, repo: 'o/api' });
  cells.issueList<never>(list).draw([
    {
      kind: 'row',
      row: {
        rowKey: key,
        item: item as never,
        fields: {
          forge: true,
          repo: true,
          logo: true,
          author: true,
          milestone: true,
        },
        logoUrl: undefined,
        triggerId: `details-trigger-${domSafeId(key)}`,
        onOpen: () => {},
        detailsRef: {
          forge: item.forge,
          repo: item.repo,
          subject: 'issue',
          number: item.number,
        },
        pills: [linkedRow(key, item.repo, [linkedPr as never], () => null)],
        onOpenLinked: () => {},
        timeZone: 'UTC',
      } as never,
    },
  ]);
  const { dialog } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }).last())
    .toBeVisible();
  await expect
    .poll(() => dialog.querySelector('[id^="linked-pill-"]'))
    .not.toBeNull();
  expect(list.querySelector('[id^="linked-pill-"]')).not.toBeNull();

  const ids = [...document.querySelectorAll('[id]')].map((el) => el.id);
  expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  cells.destroy();
  list.remove();
});

test('Retry keeps focus in the dialog body when the read starts again', async () => {
  serve({ live: 500 });
  const { dialog } = await openIt();
  await expect
    .element(page.getByRole('button', { name: 'Retry' }))
    .toBeVisible();
  window.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
  await page.getByRole('button', { name: 'Retry' }).click();

  await expect.element(page.getByText('Loading issues')).toBeVisible();
  expect(dialog.contains(document.activeElement)).toBe(true);
  expect(document.activeElement?.classList.contains('ms-loading')).toBe(true);
});

test('each page announces its own count, so a second page of the same size is heard again', async () => {
  const page30 = (from: number, nextCursor: string | null) =>
    reply({
      openCount: 90,
      closedCount: 0,
      items: Array.from({ length: 30 }, (_, i) =>
        fullMilestoneIssue({ number: from + i, title: `Issue ${from + i}` }),
      ),
      nextCursor,
    });
  const pages: Record<string, unknown> = {
    first: page30(100, 'c1'),
    c1: page30(200, 'c2'),
    c2: page30(300, null),
  };
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('state=closed'))
      return json({ ...(pages.first as object), items: [], nextCursor: null });
    const cursor = /cursor=(\w+)/.exec(url)?.[1] ?? 'first';
    return json(pages[cursor] as object);
  }) as typeof fetch;
  const { dialog } = await openIt();
  const said = () =>
    dialog.querySelector('[data-testid="ms-announce"]')?.textContent;

  await page.getByRole('button', { name: /^Show \d+ more$/ }).click();
  await expect.poll(said).toBe('30 more loaded, 60 shown');
  const firstSaid = said();

  await page.getByRole('button', { name: /^Show \d+ more$/ }).click();
  await expect.poll(said).toBe('30 more loaded, 90 shown');
  expect(said()).not.toBe(firstSaid);
});

// An issue's title and a pull request's pill ask the page for its own pop-up,
// as on the Issues overview, and never leave the dashboard for the forge. The
// pop-up replaces the dialog: it closes, and nothing is stacked under it.
const WIDTHS = [390, 768, 1280];
for (const width of WIDTHS) {
  for (const theme of ['light', 'dark'] as const) {
    test(`at ${width}px in ${theme} mode the dialog has no violations, and a title or a pill never leaves the page`, async () => {
      document.documentElement.setAttribute('data-theme', theme);
      await page.viewport(width, 900);
      const opened = vi.spyOn(window, 'open');
      const full = about({ description: LONG, state: 'open' });
      serve({ kept: full, live: full });
      const { dialog } = await openIt();
      await expect
        .element(page.getByRole('button', { name: /Export is slow/ }))
        .toBeVisible();
      await page.getByRole('button', { name: 'Show more' }).click();
      // The expanded text scrolls in its own box: the dialog stays on screen.
      expect(dialog.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        window.innerHeight,
      );

      expect(opened).not.toHaveBeenCalled();
      expect(dialog.open).toBe(true);
      const axeFor = dialogAxe(() => dialog);
      expect(
        await axeFor.clean(dialog, [
          'wcag2a',
          'wcag2aa',
          'wcag21a',
          'wcag21aa',
        ]),
      ).toEqual([]);
      expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
      opened.mockRestore();
      document.documentElement.removeAttribute('data-theme');
    });
  }
}

// What the page is asked, once the dialog is gone: the trigger is the control
// that opened this dialog, as the dialog it replaces is closed and its own
// rows are gone with it.
test('a title closes the dialog, then asks the page for the issue, with the chip as the trigger', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog, opener, handlers } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();

  await page.getByRole('button', { name: /#2 Export is slow/ }).click();

  await expect.poll(() => handlers.onOpenIssue.mock.calls.length).toBe(1);
  const [item, trigger] = handlers.onOpenIssue.mock.calls[0];
  expect(item).toMatchObject({
    forge: FORGE,
    number: 2,
    title: 'Export is slow',
  });
  expect(trigger).toBe('chip');
  // Closed when the page opens its own, and focus is the page's to place.
  expect(dialog.open).toBe(false);
  expect(document.activeElement).not.toBe(opener);
});

test('a pull request pill closes the dialog the same way', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog, handlers } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();

  (dialog.querySelector('.linked-pr') as HTMLElement).click();

  await expect.poll(() => handlers.onOpenLinked.mock.calls.length).toBe(1);
  const [pr, trigger] = handlers.onOpenLinked.mock.calls[0];
  expect(pr).toMatchObject({ number: 20 });
  expect(trigger).toBe('chip');
  expect(dialog.open).toBe(false);
});

test('a dialog that closes on Escape or Close still gives focus back, only a replacing one does not', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog, opener, reopen } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();
  await page.getByRole('button', { name: /#2 Export is slow/ }).click();
  await expect.poll(() => dialog.open).toBe(false);

  reopen();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();
  await userEvent.keyboard('{Escape}');

  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(opener);
});

test('Escape on the dialog closes it and gives focus back to the chip', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog, opener } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();

  await userEvent.keyboard('{Escape}');

  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(opener);
});

// The chain started from a row a filter has since hidden (#7036): the dialog
// falls back where the pop-up does.
for (const [way, leave] of [
  ['Escape', () => userEvent.keyboard('{Escape}')],
  ['Close', () => page.getByRole('button', { name: 'Close' }).first().click()],
] as const) {
  test(`${way} with the opener off the page puts focus on the title filter`, async () => {
    serve({ kept: reply(), live: reply() });
    const filter = document.createElement('input');
    filter.id = 'title-filter';
    document.body.appendChild(filter);
    const { dialog, opener } = await openIt();
    await expect
      .element(page.getByRole('button', { name: /Export is slow/ }))
      .toBeVisible();
    opener.hidden = true;

    await leave();

    await expect.poll(() => dialog.open).toBe(false);
    expect(document.activeElement).toBe(filter);
  });
}

test('an opener removed from the page puts focus on the title filter', async () => {
  serve({ kept: reply(), live: reply() });
  const filter = document.createElement('input');
  filter.id = 'title-filter';
  document.body.appendChild(filter);
  const { dialog, opener } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();
  opener.remove();

  await userEvent.keyboard('{Escape}');

  await expect.poll(() => dialog.open).toBe(false);
  expect(document.activeElement).toBe(filter);
});

// Opens the dialog, hides or removes what opened it, and closes on Escape.
async function escapeAfterLosing(
  controls: string,
  lose: (chip: HTMLElement) => void,
  chained = false,
) {
  serve({ kept: reply(), live: reply() });
  document.body.insertAdjacentHTML('beforeend', controls);
  const { dialog, opener } = await openIt([api], asked(), chained);
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();
  lose(opener);
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => dialog.open).toBe(false);
}

test('a chain with no element to return to, its row gone, still keeps focus', async () => {
  await escapeAfterLosing(
    '<input id="title-filter">',
    (chip) => chip.remove(),
    true,
  );
  expect(document.activeElement?.id).toBe('title-filter');
});

test('a phone falls back to the Filters button ahead of the title filter', async () => {
  await escapeAfterLosing(
    '<input id="title-filter"><button id="filters-button" aria-haspopup="dialog">Filters</button>',
    (chip) => {
      chip.hidden = true;
    },
  );
  expect(document.activeElement?.id).toBe('filters-button');
});

test('with the title filter hidden too, another control in the filter bar takes focus', async () => {
  await escapeAfterLosing(
    '<div id="bar" class="filter-bar"><input id="title-filter" hidden><select id="group"><option>All</option></select></div>',
    (chip) => {
      chip.hidden = true;
    },
  );
  expect(document.activeElement?.id).toBe('group');
});

// What the server answers a first open with nothing kept: the board's open
// issues, no closed count (#6893).
const board = (over: object = {}) =>
  reply({
    complete: false,
    closedCount: null,
    items: open,
    ...over,
  });
const liveCalls = () => calls.filter((url) => !url.includes('cached=true'));

test('a partial answer draws the open issues at once, with the closed count loading, not 0', async () => {
  serve({ kept: board(), live: reply() }, true);
  const { dialog } = await openIt();

  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();
  const closed = dialog.querySelector('#ms-closed-heading') as HTMLElement;
  expect(closed.textContent).toContain('Closed');
  expect(closed.textContent).not.toMatch(/\b0\b/);
  await expect.element(page.getByText('Loading closed issues')).toBeVisible();
  expect(dialog.querySelector('.ms-progress')).toBeNull();
  expect(dialog.querySelector('[role="meter"]')).toBeNull();
  expect(dialog.textContent).not.toMatch(/of \d+ closed/);
  const axeFor = dialogAxe(() => dialog);
  expect(
    await axeFor.clean(dialog, ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']),
  ).toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  release();
});

test('after a partial answer the live read replaces the list, the counts and the loading', async () => {
  serve({ kept: board(), live: reply() }, true);
  const { dialog } = await openIt();
  await expect.element(page.getByText('Loading closed issues')).toBeVisible();
  expect(liveCalls().length).toBeGreaterThan(0);

  release();

  await expect.element(page.getByText('1 of 3 closed')).toBeVisible();
  await userEvent.click(page.getByRole('button', { name: 'Closed 1' }));
  await expect
    .element(page.getByRole('button', { name: /Login loops/ }))
    .toBeVisible();
  expect(dialog.textContent).not.toContain('Loading closed issues');
  expect(dialog.querySelector('[role="meter"]')).not.toBeNull();
});

test('a partial answer whose live read fails keeps the open issues and stops saying loading', async () => {
  serve({ kept: board(), live: 500 });
  const { dialog } = await openIt();

  await expect
    .element(page.getByText('This list may be out of date.'))
    .toBeVisible();
  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();
  expect(dialog.textContent).not.toContain('Loading closed issues');
  expect(dialog.querySelector('[role="meter"]')).toBeNull();
  await expect
    .element(page.getByText('Closed issues could not be loaded.'))
    .toBeVisible();
  const axeFor = dialogAxe(() => dialog);
  expect(
    await axeFor.clean(dialog, ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']),
  ).toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});

test('once the live read replaced the list there are no accessibility violations', async () => {
  serve({ kept: board(), live: reply() }, true);
  const { dialog } = await openIt();
  await expect.element(page.getByText('Loading closed issues')).toBeVisible();
  release();
  await expect.element(page.getByText('1 of 3 closed')).toBeVisible();

  const axeFor = dialogAxe(() => dialog);
  expect(
    await axeFor.clean(dialog, ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']),
  ).toEqual([]);
  expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
});

test('closed and reopened mid-read, an older reply landing late changes nothing', async () => {
  let lateOld: () => void = () => {};
  let liveReads = 0;
  const stale = reply({
    items: [fullMilestoneIssue({ number: 9, title: 'Stale reply' })],
    openCount: 1,
    closedCount: 0,
  });
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('cached=true')) return json(board());
    const nth = ++liveReads;
    if (nth === 1)
      await new Promise<void>((resolve) => {
        lateOld = resolve;
      });
    return json(nth === 1 ? stale : reply());
  }) as typeof fetch;
  const { dialog, reopen } = await openIt();
  await expect.element(page.getByText('Loading closed issues')).toBeVisible();

  const shut = new Promise((resolve) =>
    dialog.addEventListener('close', resolve, { once: true }),
  );
  dialog.close();
  await shut;
  reopen();
  await expect.element(page.getByText('1 of 3 closed')).toBeVisible();
  lateOld();
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(dialog.textContent).not.toContain('Stale reply');
  await expect.element(page.getByText('1 of 3 closed')).toBeVisible();
});

test('one status element carries the closed issues from loading to failed or arrived', async () => {
  serve({ kept: board(), live: reply() }, true);
  const { dialog } = await openIt();
  const status = () =>
    dialog
      .querySelector('#ms-closed-heading')
      ?.parentElement?.querySelector('[role="status"]') as HTMLElement;
  await expect.element(page.getByText('Loading closed issues')).toBeVisible();
  const first = status();
  expect(first.closest('[aria-busy="true"]')).toBeNull();

  release();
  await expect.element(page.getByText('1 of 3 closed')).toBeVisible();
  expect(status()).toBe(first);
  expect(first.textContent?.trim()).toBe('');
});

test('one status element goes from loading to the failure message', async () => {
  serve({ kept: board(), live: 500 }, true);
  const { dialog } = await openIt();
  const status = () =>
    dialog
      .querySelector('#ms-closed-heading')
      ?.parentElement?.querySelector('[role="status"]') as HTMLElement;
  await expect.element(page.getByText('Loading closed issues')).toBeVisible();
  const first = status();

  release();
  await expect
    .element(page.getByText('Closed issues could not be loaded.'))
    .toBeVisible();
  expect(status()).toBe(first);
});

test('several repositories, one partial: no progress until every reply is complete', async () => {
  const webReply = (over: object = {}) =>
    reply({
      repo: 'o/web',
      milestone: { number: 2, title: 'v2.0', state: 'open', dueOn: null },
      openCount: 1,
      closedCount: 4,
      items: [
        fullMilestoneIssue({ number: 8, title: 'Web only', repo: 'o/web' }),
      ],
      pullRequests: {},
      ...over,
    });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  window.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (!url.includes('cached=true')) await held;
    const isWeb = url.includes('/o/web/');
    const cached = url.includes('cached=true');
    const body: Page = isWeb ? webReply() : cached ? board() : reply();
    const want = url.includes('state=closed') ? 'closed' : 'open';
    return json({
      ...body,
      items: body.items.filter((i) => i.state === want),
    });
  }) as typeof fetch;
  const { dialog } = await openIt([api, web]);

  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();
  expect(dialog.textContent).not.toMatch(/of \d+ closed/);
  expect(dialog.querySelector('[role="meter"]')).toBeNull();

  release();

  await expect.element(page.getByText('5 of 8 closed')).toBeVisible();
  expect(dialog.textContent).not.toContain('Loading closed issues');
});

const onBoard = (number: number, at = minutesAgo(90), milestone = 1) => ({
  forge: FORGE,
  repo: 'o/api',
  number,
  updatedAt: at,
  milestone: { number: milestone },
});

test('an issue added to the milestone while the dialog is open appears in it', async () => {
  const added = fullMilestoneIssue({
    number: 9,
    title: 'Fresh from the board',
  });
  issuesLanded([onBoard(1), onBoard(2)]);
  serve({ kept: reply({ items: [...open] }) });
  await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();
  const before = calls.length;

  serve({ live: reply({ items: [...open, added], openCount: 3 }) });
  issuesLanded([onBoard(1), onBoard(2), onBoard(9)]);

  await expect
    .element(page.getByRole('button', { name: /Fresh from the board/ }))
    .toBeVisible();
  expect(calls.length).toBeGreaterThan(before);
});

test('an expanded description that a re-read shortens leaves no dead Show more', async () => {
  const long = { description: LONG, state: 'open' };
  issuesLanded([onBoard(1), onBoard(2)]);
  serve({ kept: about(long, { items: [...open] }) });
  const { dialog } = await openIt();
  await page.getByRole('button', { name: 'Show more' }).click();

  serve({
    live: about({ ...long, description: 'Ship it.' }, { items: [...open] }),
  });
  issuesLanded([onBoard(1), onBoard(2), onBoard(9)]);
  await expect.element(page.getByText('Ship it.')).toBeVisible();
  await page.getByRole('button', { name: 'Show less' }).click();

  await expect.poll(() => dialog.querySelector('.ms-about button')).toBeNull();
});

test('a snapshot with nothing new for the milestone reads nothing', async () => {
  issuesLanded([onBoard(1), onBoard(2)]);
  serve({ kept: reply({ items: [...open] }) });
  await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();
  const before = calls.length;
  issuesLanded([onBoard(1), onBoard(2), onBoard(40, minutesAgo(1), 5)]);
  await new Promise((r) => setTimeout(r, 100));
  expect(calls.length).toBe(before);
});

test('a change that lands while the dialog is still reading is read after it', async () => {
  const added = fullMilestoneIssue({ number: 9, title: 'Landed mid-read' });
  issuesLanded([onBoard(1), onBoard(2)]);
  serve(
    { kept: reply({ items: [...open], complete: false }), live: reply() },
    true,
  );
  await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();

  // The live read is still waiting. The snapshot lands, the old answer comes.
  serve({ live: reply({ items: [...open, added], openCount: 3 }) });
  issuesLanded([onBoard(1), onBoard(2), onBoard(9)]);
  release();

  await expect
    .element(page.getByRole('button', { name: /Landed mid-read/ }))
    .toBeVisible();
});

test('a re-read that fails leaves the list as it was', async () => {
  issuesLanded([onBoard(1), onBoard(2)]);
  serve({ kept: reply({ items: [...open] }) });
  await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();

  serve({ live: 500 });
  issuesLanded([onBoard(1), onBoard(2), onBoard(9)]);
  await new Promise((r) => setTimeout(r, 100));

  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();
  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .toBeVisible();
});

const toggle = (name: string) => page.getByRole('button', { name });

test('Closed starts folded while issues are open, and In progress and Open start open', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt();

  await expect
    .element(toggle('Closed 1'))
    .toHaveAttribute('aria-expanded', 'false');
  await expect
    .element(toggle('Open 1'))
    .toHaveAttribute('aria-expanded', 'true');
  await expect
    .element(toggle('In progress 1'))
    .toHaveAttribute('aria-expanded', 'true');
  const closedList = dialog.querySelector(
    '[aria-labelledby="ms-closed-heading"] .ms-list',
  ) as HTMLElement;
  expect(closedList.checkVisibility()).toBe(false);

  await userEvent.click(toggle('Closed 1'));
  await expect
    .element(page.getByRole('button', { name: /Login loops/ }))
    .toBeVisible();

  await userEvent.click(toggle('Open 1'));
  await expect
    .element(page.getByRole('button', { name: /Search forgets the filter/ }))
    .not.toBeInTheDocument();
});

test('Closed starts open when nothing is left open', async () => {
  const all = reply({ items: done, openCount: 0, closedCount: 1 });
  serve({ kept: all, live: all });
  await openIt();

  await expect
    .element(toggle('Closed 1'))
    .toHaveAttribute('aria-expanded', 'true');
  await expect
    .element(page.getByRole('button', { name: /Login loops/ }))
    .toBeVisible();
});

test('a folded Closed shows no skeleton while its issues are loading', async () => {
  serve({ kept: board(), live: reply() }, true);
  const { dialog } = await openIt();

  await expect.element(page.getByText('Loading closed issues')).toBeVisible();
  expect(
    dialog.querySelector('.ms-closed-pending')?.checkVisibility() ?? false,
  ).toBe(false);
  release();
});

test('an issue reopening does not fold Closed under the reader', async () => {
  const all = reply({ items: done, openCount: 0, closedCount: 1 });
  issuesLanded([onBoard(1)]);
  serve({ kept: all });
  await openIt();
  await expect
    .element(toggle('Closed 1'))
    .toHaveAttribute('aria-expanded', 'true');

  serve({ live: reply() });
  issuesLanded([onBoard(1), onBoard(2)]);
  await expect.element(toggle('Open 1')).toBeVisible();

  await expect
    .element(toggle('Closed 1'))
    .toHaveAttribute('aria-expanded', 'true');
});

test('there is no footer: the count and the Close button live in the header and the list', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt();
  await expect.element(page.getByText('3 shown')).toBeVisible();
  expect(dialog.querySelector('.ms-footer')).toBeNull();
  // The count is the last thing in the scrolling body.
  const body = dialog.querySelector('.ms-body') as HTMLElement;
  expect(body.lastElementChild?.textContent).toContain('3 shown');
});

test('a heading and every row carry a state icon of their own shape, with a coloured edge on the heading', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt();
  await expect.element(page.getByText('3 shown')).toBeVisible();
  for (const group of ['progress', 'open', 'closed']) {
    const heading = dialog.querySelector(`#ms-${group}-heading`) as HTMLElement;
    expect(heading.querySelector('svg.state-icon')).not.toBeNull();
    expect(heading.dataset.state).toBe(group);
    expect(getComputedStyle(heading).borderInlineStartWidth).toBe('3px');
  }
  const states = (key: string) =>
    dialog
      .querySelector(`[data-milestone-issue-key$="#${key}"] .row-state`)
      ?.getAttribute('data-state');
  expect(states('1')).toBe('open');
  expect(states('2')).toBe('progress');
  expect(states('3')).toBe('closed');
  const shapes = new Set(
    [...dialog.querySelectorAll('.row-state')].map((el) => el.innerHTML),
  );
  expect(shapes.size).toBe(3);
});

test('one repository: rows drop the repository name; several keep it', async () => {
  serve({ kept: reply(), live: reply() });
  const one = await openIt();
  await expect.element(page.getByText('3 shown')).toBeVisible();
  expect(one.dialog.querySelectorAll('.row .repo-name')).toHaveLength(0);
});

test('several repositories: rows keep the repository name', async () => {
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt([api, web]);
  await expect
    .poll(() => dialog.querySelectorAll('.row').length)
    .toBeGreaterThan(0);
  expect(dialog.querySelectorAll('.row .repo-name').length).toBeGreaterThan(0);
});

test('on a phone the dialog is a full-screen sheet', async () => {
  await page.viewport(390, 800);
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt();
  await expect.element(page.getByText('3 shown')).toBeVisible();
  const box = dialog.getBoundingClientRect();
  expect(box.left).toBe(0);
  expect(box.top).toBe(0);
  expect(box.width).toBe(window.innerWidth);
  expect(box.height).toBe(window.innerHeight);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
    window.innerWidth,
  );
});

test('while the total is unknown the button says Show more, with no number', async () => {
  const more = reply({
    openCount: 40,
    closedCount: null,
    items: Array.from({ length: 30 }, (_, i) =>
      fullMilestoneIssue({ number: 100 + i, title: `Issue ${100 + i}` }),
    ),
    nextCursor: 'c1',
  });
  serve({ kept: more, live: 404 });
  const { dialog } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /^Show( \d+)? more$/ }))
    .toBeVisible();
  expect(dialog.textContent).not.toMatch(/Show \d+ more/);
});

test('a closed row with no closing date and no pull request still carries the word Closed for a screen reader', async () => {
  const bare = closedMilestoneIssue({
    number: 3,
    title: 'Login loops',
    closedAt: null,
    closedBy: null,
  });
  serve({
    kept: reply({ items: [...open, bare] }),
    live: reply({ items: [...open, bare] }),
  });
  const { dialog } = await openIt();
  await userEvent.click(page.getByRole('button', { name: 'Closed 1' }));
  await expect
    .element(page.getByRole('button', { name: /Login loops/ }))
    .toBeVisible();

  const row = dialog.querySelector(
    '[data-milestone-issue-key$="#3"]',
  ) as HTMLElement;
  const word = row.querySelector('.closed-word');
  expect(word?.textContent).toBe('Closed');
  expect(row.textContent).not.toContain('closed 3d ago');
  expect(row.textContent).not.toContain('Closed by');
  const axeFor = dialogAxe(() => dialog);
  expect(
    await axeFor.clean(dialog, ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']),
  ).toEqual([]);
});

test('several repositories at 390px: every row shows its repository name', async () => {
  await page.viewport(390, 844);
  const rows = [
    fullMilestoneIssue({
      number: 1,
      repo: 'o/api',
      title: 'Search forgets the filter',
    }),
    fullMilestoneIssue({ number: 2, repo: 'o/web', title: 'Export is slow' }),
  ];
  const answer = reply({ items: rows, openCount: 2, closedCount: 0 });
  serve({ kept: answer, live: answer });
  const { dialog } = await openIt([api, web]);
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }).first())
    .toBeVisible();
  const names = [...dialog.querySelectorAll<HTMLElement>('.row .repo-name')];
  expect(names.length).toBeGreaterThan(0);
  for (const name of names) {
    expect(
      getComputedStyle(name.closest('.repo') as HTMLElement).display,
    ).not.toBe('none');
    expect(name.getBoundingClientRect().width).toBeGreaterThan(0);
  }
  await page.viewport(1280, 800);
});

test('one repository at 390px: the empty repository cell is gone, so the title takes its line', async () => {
  await page.viewport(390, 844);
  serve({ kept: reply(), live: reply() });
  const { dialog } = await openIt();
  await expect
    .element(page.getByRole('button', { name: /Export is slow/ }))
    .toBeVisible();
  const cell = dialog.querySelector('.row .repo') as HTMLElement;
  expect(getComputedStyle(cell).display).toBe('none');
  const row = cell.closest('.row') as HTMLElement;
  expect(getComputedStyle(row).gridTemplateAreas).toBe(
    '"title go" "meta meta"',
  );
  await page.viewport(1280, 800);
});

test('an open row someone else wrote is marked as an outside contributor, a closed one is not', async () => {
  const theirs = { author: 'stranger', authorIsMe: false, authorIsBot: false };
  const items = [
    fullMilestoneIssue({ number: 1, title: 'Theirs', ...theirs }),
    closedMilestoneIssue({ number: 3, title: 'Done by them', ...theirs }),
  ];
  serve({ kept: reply({ items }), live: reply({ items }) });
  const { dialog } = await openIt();
  await userEvent.click(page.getByRole('button', { name: 'Closed 1' }));
  await expect
    .element(page.getByRole('button', { name: /Done by them/ }))
    .toBeVisible();

  expect(rowOf(dialog, 1).textContent).toContain('Outside contributor');
  expect(rowOf(dialog, 3).textContent).not.toContain('Outside contributor');
});
