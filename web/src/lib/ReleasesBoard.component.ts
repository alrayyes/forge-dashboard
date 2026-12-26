import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { registerForgeCapabilities, resetForgeCapabilities } from './forges';
import ReleasesBoard from './ReleasesBoard.svelte';
import { releasePackages } from './release-packages.svelte';
import { body, json, LIST, release, WAITING } from './releases-fixture';
import { releasesState } from './releases-state.svelte';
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

async function open(onfilters: () => void = () => {}) {
  await page.viewport(1280, 900);
  await render(ReleasesBoard, {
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
