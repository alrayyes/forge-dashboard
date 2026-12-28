import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { registerForgeCapabilities, resetForgeCapabilities } from './forges';
import { type ChartScope, type Counted, listHref } from './insights';
import ReleasesBoard from './ReleasesBoard.svelte';
import { releasePackages } from './release-packages.svelte';
import { body, json, LIST, release, WAITING } from './releases-fixture';
import { releasesState, waitingListed } from './releases-state.svelte';
import { defaultFilters } from './releases-view';

// What the Releases page's header, filters and published list do (#8065). How
// they look is in ReleasesBoard-look.component.ts.

const realFetch = window.fetch;
const address = location.pathname + location.search;
let asked: string[] = [];
let answer: (query: URLSearchParams) => Response | Promise<Response>;

const lastQuery = () =>
  new URL(asked.at(-1) as string, location.origin).searchParams;
const rows = () => [...document.querySelectorAll('.release-row')];
const waitingSection = () =>
  document.querySelector<HTMLElement>('.releases-waiting');
const text = (selector: string) =>
  document.querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();

const snippet = (html: string) =>
  createRawSnippet(() => ({ render: () => html }));

async function open(onfilters: () => void = () => {}, paused = false) {
  await page.viewport(1280, 900);
  return render(ReleasesBoard, {
    paused,
    waiting: snippet('<div id="pr-rows">waiting rows</div>'),
    actions: snippet('<span>live</span>'),
    waitingPending: false,
    onfilters,
  });
}
const ready = () => expect.poll(() => rows().length).toBeGreaterThan(0);
const pill = (group: string, name: RegExp) =>
  page.getByRole('radiogroup', { name: group }).getByRole('radio', { name });

beforeEach(() => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub', brandMark: 'github' } },
    {
      forge: 'forgejo',
      capabilities: { label: 'Forgejo', brandMark: 'forgejo' },
    },
  ] as never);
  asked = [];
  answer = () => json(body());
  window.fetch = (async (url: string) => {
    if (!String(url).startsWith('/api/v1/releases?'))
      return new Promise<Response>(() => {});
    asked.push(String(url));
    return answer(lastQuery());
  }) as unknown as typeof fetch;
  // The filters fold away above phone width: a reader who opened them.
  localStorage.setItem('forge-board-filters-open', 'yes');
  releasesState.filters = defaultFilters();
  releasesState.waiting = WAITING;
});
afterEach(() => {
  vi.useRealTimers();
  resetForgeCapabilities();
  localStorage.removeItem('forge-board-filters-open');
  document.documentElement.removeAttribute('data-filters-open');
  window.fetch = realFetch;
  history.replaceState(history.state, '', address);
  // The release dialog is mounted once and stays on the page: only close it.
  for (const open of document.querySelectorAll('dialog[open]'))
    (open as HTMLDialogElement).close();
});

test('draws what waits to ship above what is published', async () => {
  await open();
  await ready();

  expect(
    [
      ...document.querySelectorAll(
        '.board h1, .releases-waiting > h2, .releases-published > h2',
      ),
    ].map((h) => h.textContent?.replace(/\s+/g, ' ').trim()),
  ).toEqual(['Releases', 'Waiting to ship 2', 'Published 3']);
  expect(text('#releases-count')).toBe('5 releases');
  const [first, second, third] = rows().map((row) =>
    row.textContent?.replace(/\s+/g, ' '),
  );
  expect(first).toContain('demo-org/gadget-api');
  expect(first).toContain('v2.1.0');
  expect(first).toContain('Latest');
  expect(first).toContain('Adds the gadget.');
  expect(first).toContain('published 35m ago');
  // A title that repeats the tag is left off; one that differs shows.
  expect(rows()[0]?.querySelector('.release-name')).toBeNull();
  expect(second).toContain('Release candidate');
  expect(second).toContain('Pre-release');
  expect(third).not.toContain('Latest');
  expect(lastQuery().get('sort')).toBe('newest');
  expect(lastQuery().get('perPage')).toBe('25');
});

test('a filter asks again from page 1, goes to the address and narrows the waiting list', async () => {
  const onfilters = vi.fn();
  answer = (q) =>
    json(body(LIST, { total: 60, all: 60, page: Number(q.get('page')) }));
  await open(onfilters);
  await ready();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect.poll(() => lastQuery().get('page')).toBe('2');

  await pill('Forge', /^Forgejo/).click();

  await expect.poll(() => lastQuery().get('forge')).toBe('forgejo');
  expect(lastQuery().get('page')).toBe('1');
  expect(location.search).toBe('?forge=forgejo');
  expect(releasesState.filters.forge).toBe('forgejo');
  expect(onfilters).toHaveBeenCalled();
});

test('the address sets the filters on arrival', async () => {
  history.replaceState(history.state, '', '?versions=latest&sort=repository');
  await open();
  await ready();

  expect(lastQuery().get('latest')).toBe('true');
  expect(lastQuery().get('sort')).toBe('repository');
  // Latest only is about published releases.
  expect(waitingSection()?.hidden).toBe(true);
  await expect.element(pill('Versions', /^Latest only/)).toBeChecked();
});

test('Waiting to ship leaves the published list out', async () => {
  await open();
  await ready();

  await pill('Status', /^Waiting to ship/).click();

  await expect.poll(rows).toEqual([]);
  expect(document.querySelector('.releases-published')).toBeNull();
  expect(waitingSection()?.hidden).toBe(false);
  expect(text('#releases-count')).toBe('2 of 5 releases');
});

test('a choice that would leave nothing is not applied, and says why', async () => {
  answer = () =>
    json(body(LIST, { counts: { ...body().counts, prerelease: 0 } }));
  await open();
  await ready();
  const before = asked.length;

  await pill('Status', /^Pre-release/).click();

  await expect
    .element(page.getByText('No pre-release matches the other filters.'))
    .toBeVisible();
  expect(asked.length).toBe(before);
});

test('typing is asked for once it pauses, and "/" reaches the box', async () => {
  await open();
  await ready();
  const before = asked.length;

  await userEvent.keyboard('/');
  await userEvent.keyboard('widget');

  await expect.poll(() => lastQuery().get('q')).toBe('widget');
  expect(asked.length).toBe(before + 1);
});

test('nothing matching says so and undoes one filter at a time', async () => {
  history.replaceState(history.state, '', '?q=nothing&versions=latest');
  releasesState.waiting = [];
  answer = (q) => json(q.get('q') ? body([], { total: 0, all: 3 }) : body());
  await open();

  await expect
    .element(page.getByText('No release matches these filters.').first())
    .toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).last().click();

  await ready();
  expect(lastQuery().get('q')).toBeNull();
  expect(lastQuery().get('latest')).toBe('true');
});

test('no releases at all says when they will show', async () => {
  answer = () => json(body([], { total: 0, all: 0 }));
  await open();

  await expect
    .element(
      page.getByText(
        'No releases yet. When a repository you track publishes one, it shows here.',
      ),
    )
    .toBeVisible();
});

test('a failed read says so, and Retry reads again', async () => {
  answer = () => json({}, 502);
  await open();

  await expect
    .poll(() => text('.releases-failed p'))
    .toBe('Could not load the releases: the server answered 502.');
  expect(
    document.querySelector('.releases-failed[role="alert"]'),
  ).not.toBeNull();
  await expect
    .element(page.getByRole('button', { name: 'Copy error details' }))
    .toBeVisible();
  // What waits to ship is read by the board, and stays.
  expect(waitingSection()?.hidden).toBe(false);

  answer = () => json(body());
  await page.getByRole('button', { name: 'Retry' }).click();
  await ready();
});

test('a forge that cannot be read is named over the list', async () => {
  answer = () =>
    json(
      body(LIST, {
        forges: [
          { forge: 'github', readable: true },
          {
            forge: 'forgejo',
            readable: false,
            lastReadAt: new Date(Date.now() - 42 * 60_000).toISOString(),
          },
        ],
      }),
    );
  await open();
  await ready();

  expect(text('.releases-unreadable')).toBe(
    "Forgejo can't be read right now, so its releases are the ones last read 42m ago.",
  );
});

test('a change on the dashboard stream reads the page shown again', async () => {
  const listeners = new Map<string, () => void>();
  releasePackages.follow({
    addEventListener: (name: string, fn: unknown) =>
      listeners.set(name, fn as () => void),
  } as never);
  await open();
  await ready();
  const before = asked.length;

  answer = () =>
    json(body([release({ id: 9, tag: 'v9.0.0', name: 'v9.0.0' }), ...LIST]));
  listeners.get('needsYou')?.();

  await expect.poll(() => rows().length).toBe(4);
  expect(asked.length).toBe(before + 1);
});

test('Enter on a published row opens the release, and Escape gives the focus back', async () => {
  await open();
  await ready();
  const tag = rows()[0]?.querySelector(
    'button.release-tag',
  ) as HTMLButtonElement;

  tag.focus();
  await userEvent.keyboard('{Enter}');

  const dialog = () =>
    document.querySelector<HTMLDialogElement>('dialog[open]');
  await expect.poll(dialog, { timeout: 10_000 }).not.toBeNull();
  await userEvent.keyboard('{Escape}');
  await expect.poll(dialog).toBeNull();
  await expect.poll(() => document.activeElement).toBe(tag);
});

test('a click on a row opens the release, and Escape gives the row back', async () => {
  await open();
  await ready();
  const title = () =>
    rows()[0]?.querySelector<HTMLButtonElement>('button.release-tag');

  await userEvent.click(
    rows()[0]?.querySelector('.release-summary') as Element,
  );

  const dialog = () =>
    document.querySelector<HTMLDialogElement>('dialog[open]');
  await expect.poll(dialog, { timeout: 10_000 }).not.toBeNull();
  await userEvent.keyboard('{Escape}');
  await expect.poll(dialog).toBeNull();
  await expect.poll(() => document.activeElement).toBe(title());
});

// Automatic re-reads wait while the Live updates switch is off or the list is
// in use, as the pull request rows do.

function stream() {
  const listeners = new Map<string, () => void>();
  releasePackages.follow({
    addEventListener: (name: string, fn: unknown) =>
      listeners.set(name, fn as () => void),
  } as never);
  return () => listeners.get('needsYou')?.();
}

// Every way the page reads on its own.
function readOnItsOwn(needsYou: () => void) {
  vi.advanceTimersByTime(60_000);
  document.dispatchEvent(new Event('visibilitychange'));
  needsYou();
}

const fakeClock = () =>
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
const oneMore = () =>
  json(body([release({ id: 9, tag: 'v9.0.0', name: 'v9.0.0' }), ...LIST]));

test('with Live updates off nothing is re-read until it is on again', async () => {
  fakeClock();
  const needsYou = stream();
  const view = await open(undefined, true);
  await ready();
  const before = asked.length;
  answer = oneMore;

  readOnItsOwn(needsYou);
  expect(asked.length).toBe(before);

  await view.rerender({ paused: false });
  await expect.poll(() => rows().length).toBe(4);
  expect(asked.length).toBe(before + 1);
});

test('rows under the pointer stay until it leaves the list', async () => {
  fakeClock();
  const needsYou = stream();
  await open();
  await ready();
  await userEvent.hover(rows()[0] as Element);
  const before = asked.length;
  answer = oneMore;

  readOnItsOwn(needsYou);
  expect(asked.length).toBe(before);

  await userEvent.hover(document.querySelector('.releases-waiting') as Element);
  await expect.poll(() => rows().length).toBe(4);
});

test('rows with the focus on them stay until it leaves the list', async () => {
  fakeClock();
  const needsYou = stream();
  await open();
  await ready();
  const tag = rows()[0]?.querySelector('button') as HTMLButtonElement;
  tag.focus();
  const before = asked.length;
  answer = oneMore;

  readOnItsOwn(needsYou);
  expect(asked.length).toBe(before);

  tag.blur();
  await expect.poll(() => rows().length).toBe(4);
});

// A click leaves the focus on what it pressed, where the reader can't see it.
test('focus left behind by a click holds nothing back', async () => {
  fakeClock();
  await open();
  await ready();
  const tag = rows()[0]?.querySelector('button') as HTMLButtonElement;
  document.body.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true }),
  );
  tag.focus();
  answer = oneMore;

  vi.advanceTimersByTime(60_000);

  await expect.poll(() => rows().length).toBe(4);
});

test('a re-read that lands after the list came into use is not drawn', async () => {
  const needsYou = stream();
  await open();
  await ready();
  let land = () => {};
  answer = () =>
    new Promise<Response>((done) => {
      land = () => done(oneMore());
    });
  needsYou();
  const tag = rows()[0]?.querySelector('button') as HTMLButtonElement;
  tag.focus();
  answer = oneMore;
  land();
  await new Promise((done) => setTimeout(done, 50));
  expect(rows().length).toBe(3);

  tag.blur();
  await expect.poll(() => rows().length).toBe(4);
});

test('the minute timer reads nothing while the tab is hidden', async () => {
  fakeClock();
  await open();
  await ready();
  const before = asked.length;
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => true,
  });
  try {
    vi.advanceTimersByTime(180_000);
    expect(asked.length).toBe(before);
  } finally {
    delete (document as { hidden?: boolean }).hidden;
  }
});

// A count on Insights opens this page with the filters its charts had (#8980).

const pull = (number: number, over: Record<string, unknown>) => ({
  forge: 'github',
  repo: 'demo-org/gadget-api',
  number,
  title: 'chore(main): release 2.2.0',
  author: 'ann',
  labels: [{ name: 'autorelease: pending' }],
  ci: 'success',
  ...over,
});
const GADGET = pull(12, {});
const WIDGET = pull(13, {
  repo: 'demo-org/widget-ui',
  title: 'chore(main): release 3.0.0',
  author: 'bob',
  authorIsMe: false,
  labels: [{ name: 'kind/urgent' }],
  ci: 'failure',
});
const NO_SCOPE: ChartScope = {
  forge: '',
  repo: [],
  author: [],
  label: [],
  title: '',
  from: '',
  showDependencyDashboard: false,
};

async function follow(
  scope: Partial<ChartScope>,
  counted: Counted = {},
  waiting = [GADGET, WIDGET],
) {
  const href = listHref('releases', { ...NO_SCOPE, ...scope }, counted);
  history.replaceState(history.state, '', href.slice(href.indexOf('?')));
  releasesState.waiting = waiting;
  await open();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
}
const listed = () =>
  releasesState.waiting.filter(waitingListed).map((row) => row.number);

test.each([
  ['title', { title: '3.0.0' }, {}],
  ['repository', { repo: ['github:demo-org/widget-ui'] }, {}],
  ['one repository count', {}, { repo: WIDGET }],
  ['author', { author: ['github:bob'] }, {}],
  ['label', { label: ['kind/urgent'] }, {}],
  ['CI', {}, { ci: 'failure' as const }],
  ['From', { from: 'outside' }, {}],
])('a count link keeps the %s filter', async (_name, scope, counted) => {
  await follow(scope, counted);

  await expect.poll(listed).toEqual([13]);
  await expect.poll(() => text('#releases-count')).toBe('1 of 5 releases');
  expect(text('.releases-waiting .section-count')).toBe('1');
  // A published release is no release pull request: none was counted.
  expect(document.querySelector('.releases-published')).toBeNull();
});

test('a filtered count link leaves drafts out, as its count did', async () => {
  await follow({ author: ['github:ann'] }, {}, [
    GADGET,
    pull(14, { draft: true }),
    WIDGET,
  ]);

  await expect.poll(listed).toEqual([12]);
});

test('a count link with no Insights filter shows the whole page', async () => {
  await follow({});
  await ready();

  expect(listed()).toEqual([12, 13]);
  expect(text('#releases-count')).toBe('5 releases');
  expect(document.querySelector('.releases-link')).toBeNull();
});

test('what a count link filtered is named, kept in the address and cleared', async () => {
  await follow({ author: ['github:bob'] }, { ci: 'failure' });

  await expect
    .poll(() => text('.releases-link'))
    .toBe(
      'From your link: author bob, CI failing. Only release pull requests waiting to ship match these.',
    );
  await pill('Forge', /^GitHub/).click();
  await expect.poll(() => location.search).toContain('author=github%3Abob');

  await page.getByRole('button', { name: 'Clear filters' }).click();

  await ready();
  expect(listed()).toEqual([12, 13]);
  expect(location.search).toBe('');
});

test('a count link that matches nothing any more says so', async () => {
  await follow({ title: 'nothing' });

  await expect
    .element(page.getByText('No release matches these filters.').first())
    .toBeVisible();
  await page.getByRole('button', { name: 'Show all releases' }).click();
  await ready();
  expect(listed()).toEqual([12, 13]);
});
