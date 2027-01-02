import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  type ChartScope,
  type Counted,
  listHref,
} from '#lib/features/insights/index.js';
import { ReleasesBoard } from '#lib/features/releases/index.js';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from './data/forges';
import { body, json, LIST, release, WAITING } from './data/releases-fixture';
import { relativeTime } from './features/rows/index.js';
import { releasePackages } from './release-packages.svelte';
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
const tab = (name: 'Waiting' | 'Published') =>
  page.getByRole('tab', { name, exact: true });
const selected = () => text('[role="tab"][aria-selected="true"]');
const searchBox = () => page.getByRole('searchbox');
// The heading a reader sees: the other tab's is hidden.
const headings = () =>
  [...document.querySelectorAll<HTMLElement>('.board h1')]
    .filter((h) => h.checkVisibility())
    .map((h) => h.textContent?.trim());

async function open(onfilters: () => void = () => {}, paused = false) {
  await page.viewport(1280, 900);
  return render(ReleasesBoard, {
    paused,
    waiting: snippet('<div id="pr-rows">waiting rows</div>'),
    actions: snippet('<span>live</span>'),
    waitingPending: false,
    ago: relativeTime,
    onfilters,
  });
}
const ready = () => expect.poll(() => rows().length).toBeGreaterThan(0);
// Arrive on the Published tab, and wait for its rows.
async function openPublished(onfilters: () => void = () => {}, paused = false) {
  history.replaceState(history.state, '', '#published');
  const view = await open(onfilters, paused);
  await ready();
  return view;
}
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

test('arrives on Waiting, with no published release shown or read', async () => {
  await open();

  expect(selected()).toBe('Waiting');
  expect(headings()).toEqual(['Waiting to ship']);
  expect(text('#releases-count')).toBe('2 releases');
  expect(waitingSection()?.hidden).toBe(false);
  expect(rows()).toEqual([]);
  expect(asked).toEqual([]);
});

test('Published shows the published releases, and Back returns to Waiting', async () => {
  await open();

  // The pull request board draws into these rows: they outlive the tab change.
  const drawn = document.querySelector('#pr-rows');
  await tab('Published').click();
  await ready();

  expect(document.querySelector('#pr-rows')).toBe(drawn);
  expect(location.hash).toBe('#published');
  expect(selected()).toBe('Published');
  expect(headings()).toEqual(['Published releases']);
  expect(text('#releases-count')).toBe('3 releases');
  expect(waitingSection()?.hidden).toBe(true);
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

  history.back();
  await expect.poll(selected).toBe('Waiting');
  expect(rows()).toEqual([]);
});

test('an address with #published opens Published', async () => {
  await openPublished();

  expect(selected()).toBe('Published');
  expect(headings()).toEqual(['Published releases']);
});

test.each([
  ['published', /^Stable/],
  ['prerelease', /^Pre-release/],
])(
  'an old link to status=%s opens Published with its Type',
  async (status, type) => {
    history.replaceState(history.state, '', `?status=${status}`);
    await open();
    await ready();

    expect(selected()).toBe('Published');
    expect(location.hash).toBe('#published');
    expect(location.search).toBe(`?status=${status}`);
    expect(lastQuery().get('status')).toBe(status);
    await expect.element(pill('Type', type)).toBeChecked();
  },
);

test('the address sets the filters on arrival', async () => {
  history.replaceState(history.state, '', '?versions=latest&sort=repository');
  await open();
  await ready();

  expect(selected()).toBe('Published');
  expect(lastQuery().get('latest')).toBe('true');
  expect(lastQuery().get('sort')).toBe('repository');
  await expect.element(pill('Versions', /^Latest only/)).toBeChecked();
});

test('each tab has the filters that apply to it', async () => {
  const groups = () =>
    [...document.querySelectorAll('[role="radiogroup"]')].map(
      (group) =>
        document.getElementById(group.getAttribute('aria-labelledby') ?? '')
          ?.textContent,
    );
  await open();

  expect(groups()).toEqual(['Forge']);
  await expect
    .element(page.getByRole('combobox', { name: 'Publish date' }))
    .not.toBeInTheDocument();

  await tab('Published').click();
  await ready();

  expect(groups()).toEqual(['Type', 'Forge', 'Versions']);
  await expect.element(pill('Type', /^All/)).toBeChecked();
});

test('a filter on Waiting narrows the waiting list and goes to the address', async () => {
  const onfilters = vi.fn();
  await open(onfilters);

  await pill('Forge', /^Forgejo/).click();

  await expect.poll(() => location.search).toBe('?forge=forgejo');
  expect(releasesState.filters.forge).toBe('forgejo');
  expect(onfilters).toHaveBeenCalled();
  expect(text('#releases-count')).toBe('1 of 2 releases');
});

test('a filter on Published asks again from page 1 and leaves Waiting alone', async () => {
  answer = (q) =>
    json(body(LIST, { total: 60, all: 60, page: Number(q.get('page')) }));
  await openPublished();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect.poll(() => lastQuery().get('page')).toBe('2');

  await pill('Forge', /^Forgejo/).click();

  await expect.poll(() => lastQuery().get('forge')).toBe('forgejo');
  expect(lastQuery().get('page')).toBe('1');
  expect(location.search + location.hash).toBe('?forge=forgejo#published');
  expect(releasesState.filters.forge).toBe('');
});

test('each tab keeps its own filters while the page is open', async () => {
  await open();
  await searchBox().fill('gadget');
  await expect.poll(() => location.search).toBe('?q=gadget');

  await tab('Published').click();
  await ready();

  await expect.element(searchBox()).toHaveValue('');
  expect(location.search).toBe('');
  expect(lastQuery().get('q')).toBeNull();
  await searchBox().fill('widget');
  await expect.poll(() => location.search).toBe('?q=widget');

  await tab('Waiting').click();
  await expect.element(searchBox()).toHaveValue('gadget');
  expect(location.search).toBe('?q=gadget');
  expect(text('#releases-count')).toBe('1 of 2 releases');
  expect(releasesState.filters.search).toBe('gadget');

  await tab('Published').click();
  await expect.element(searchBox()).toHaveValue('widget');
  expect(location.search).toBe('?q=widget');
});

test('Back reads the address it returns to', async () => {
  history.replaceState(history.state, '', '?q=gadget');
  await open();
  await tab('Published').click();
  await ready();

  history.back();

  await expect.poll(selected).toBe('Waiting');
  await expect.element(searchBox()).toHaveValue('gadget');
});

test('the arrow, Home and End keys move between the tabs', async () => {
  await open();
  (tab('Waiting').element() as HTMLElement).focus();

  for (const [key, name, hash] of [
    ['{ArrowRight}', 'Published', '#published'],
    ['{ArrowLeft}', 'Waiting', '#waiting'],
    ['{End}', 'Published', '#published'],
    ['{Home}', 'Waiting', '#waiting'],
  ] as const) {
    await userEvent.keyboard(key);
    await expect.poll(selected).toBe(name);
    expect(location.hash).toBe(hash);
    expect(document.activeElement).toBe(tab(name).element());
  }
});

test('nothing waiting offers the published releases', async () => {
  releasesState.waiting = [];
  await open();

  await page.getByRole('link', { name: 'See published releases' }).click();

  await ready();
  expect(selected()).toBe('Published');
  await expect
    .poll(() => document.activeElement)
    .toBe(tab('Published').element());
});

test.each(['ctrlKey', 'metaKey', 'shiftKey'])(
  'a click with %s on the way to Published is left to the browser',
  async (key) => {
    releasesState.waiting = [];
    await open();
    const link = page.getByRole('link', { name: 'See published releases' });
    await expect.element(link).toBeInTheDocument();
    let taken: boolean | undefined;
    // Heard after the page's own handler; then stops the test page from moving.
    const last = (event: MouseEvent) => {
      taken = event.defaultPrevented;
      event.preventDefault();
    };
    window.addEventListener('click', last);

    link.element().dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        [key]: true,
      }),
    );
    window.removeEventListener('click', last);

    expect(taken).toBe(false);
    expect(selected()).toBe('Waiting');
  },
);

test.each(['popstate', 'hashchange'])(
  "another page's %s leaves its address alone",
  async (event) => {
    await open();
    await searchBox().fill('zzz');

    // Back to another page: the address is already that page's.
    history.replaceState(history.state, '', '/issues.html');
    window.dispatchEvent(new Event(event));

    expect(location.pathname + location.search + location.hash).toBe(
      '/issues.html',
    );
  },
);

test('something waiting offers no way past it', async () => {
  await open();

  await expect
    .element(page.getByRole('link', { name: 'See published releases' }))
    .not.toBeInTheDocument();
});

test('a choice that would leave nothing is not applied, and says why', async () => {
  answer = () =>
    json(body(LIST, { counts: { ...body().counts, prerelease: 0 } }));
  await openPublished();
  const before = asked.length;

  await pill('Type', /^Pre-release/).click();

  await expect
    .element(page.getByText('No pre-release matches the other filters.'))
    .toBeVisible();
  expect(asked.length).toBe(before);
});

test('typing is asked for once it pauses, and "/" reaches the box', async () => {
  await openPublished();
  const before = asked.length;

  await userEvent.keyboard('/');
  await userEvent.keyboard('widget');

  await expect.poll(() => lastQuery().get('q')).toBe('widget');
  expect(asked.length).toBe(before + 1);
});

test('nothing matching says so and undoes one filter at a time', async () => {
  history.replaceState(history.state, '', '?q=nothing&versions=latest');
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
  history.replaceState(history.state, '', '#published');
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
  history.replaceState(history.state, '', '#published');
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
  await expect.element(searchBox()).toBeEnabled();
  await expect
    .element(page.getByRole('button', { name: /^Filters/ }))
    .toBeVisible();
  // What waits to ship is read by the board: its tab says nothing of this.
  await tab('Waiting').click();
  expect(document.querySelector('.releases-failed')).toBeNull();
  expect(waitingSection()?.hidden).toBe(false);
  await tab('Published').click();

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
  await openPublished();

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
  await openPublished();
  const before = asked.length;

  answer = () =>
    json(body([release({ id: 9, tag: 'v9.0.0', name: 'v9.0.0' }), ...LIST]));
  listeners.get('needsYou')?.();

  await expect.poll(() => rows().length).toBe(4);
  expect(asked.length).toBe(before + 1);
});

test('Enter on a published row opens the release, and Escape gives the focus back', async () => {
  await openPublished();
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
  await openPublished();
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
  const view = await openPublished(undefined, true);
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
  await openPublished();
  await userEvent.hover(rows()[0] as Element);
  const before = asked.length;
  answer = oneMore;

  readOnItsOwn(needsYou);
  expect(asked.length).toBe(before);

  await userEvent.hover(tab('Waiting'));
  await expect.poll(() => rows().length).toBe(4);
});

test('rows with the focus on them stay until it leaves the list', async () => {
  fakeClock();
  const needsYou = stream();
  await openPublished();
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
  await openPublished();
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
  await openPublished();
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
  await openPublished();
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
  await expect.poll(() => text('#releases-count')).toBe('1 of 2 releases');
  // A published release is no release pull request: none was counted.
  expect(selected()).toBe('Waiting');
});

test('a filtered count link leaves drafts out, as its count did', async () => {
  await follow({ author: ['github:ann'] }, {}, [
    GADGET,
    pull(14, { draft: true }),
    WIDGET,
  ]);

  await expect.poll(listed).toEqual([12]);
});

test('a count link with no Insights filter shows the whole list', async () => {
  await follow({});

  expect(listed()).toEqual([12, 13]);
  expect(text('#releases-count')).toBe('2 releases');
  expect(document.querySelector('.releases-link')).toBeNull();
});

test('what a count link filtered is named, kept in the address and cleared', async () => {
  await follow({ author: ['github:bob'] }, { ci: 'failure' });

  await expect
    .poll(() => text('.releases-link'))
    .toBe('From your link: author bob, CI failing.');
  await pill('Forge', /^GitHub/).click();
  await expect.poll(() => location.search).toContain('author=github%3Abob');

  await page.getByRole('button', { name: 'Clear filters' }).click();

  await expect.poll(listed).toEqual([12, 13]);
  expect(listed()).toEqual([12, 13]);
  expect(location.search).toBe('');
});

test('a count link that matches nothing any more says so', async () => {
  await follow({ title: 'nothing' });

  await expect
    .element(page.getByText('No release matches these filters.').first())
    .toBeVisible();
  await page.getByRole('button', { name: 'Show all releases' }).click();
  await expect.poll(listed).toEqual([12, 13]);
});
