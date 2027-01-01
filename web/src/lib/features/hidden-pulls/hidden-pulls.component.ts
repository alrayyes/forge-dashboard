import axe from 'axe-core';
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { page as browser } from 'vitest/browser';
import { createHiddenRows } from '../../hidden-list-rows.js';
import {
  HiddenPanel,
  type HiddenPull,
  HiddenPulls,
  HiddenToggle,
} from './index.js';

// Hide one pull request (#841): the link to the hidden ones, the status line
// and the list, drawn from one state. The page around it is in
// web/src/routes/(app)/dashboard-hide-pull-request.component.ts.

const mounted: ReturnType<typeof mount>[] = [];
const drawn: HiddenPulls[] = [];
const pr: HiddenPull = {
  forge: 'hub',
  repo: 'o/r',
  number: 2,
  title: 'Two',
};

afterEach(() => {
  // An open list listens for the tab being shown; none outlives its test.
  for (const state of drawn.splice(0)) state.setOpen(false);
  for (const component of mounted.splice(0)) void unmount(component);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function draw(
  answers: { status?: number; hidden?: HiddenPull[] } = {},
  view: 'pulls' | 'bots' | 'releases' = 'pulls',
) {
  const posts: { url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(null, { status: answers.status ?? 204 });
    }
    return Response.json({
      pullRequests: [
        ...(answers.hidden ?? []).map((p) => ({ ...p, hidden: true })),
        { ...pr, number: 9 },
      ],
    });
  });
  const state = new HiddenPulls();
  drawn.push(state);
  const refresh = vi.fn(async () => {});
  state.connect(refresh);
  for (const component of [HiddenToggle, HiddenPanel])
    mounted.push(
      mount(component, {
        target: document.body,
        props: { hidden: state, view },
      }),
    );
  flushSync();
  const byId = (id: string) => document.getElementById(id) as HTMLElement;
  return {
    state,
    posts,
    refresh,
    toggle: () => byId('hidden-prs-toggle'),
    toggleExists: () => document.getElementById('hidden-prs-toggle') !== null,
    panel: () => byId('hidden-prs-panel'),
    status: () => byId('hide-status'),
    items: () => [...document.querySelectorAll('#hidden-prs-list .row')],
  };
}

// The page's own filters and sort, which the group follows (#6513).
type Strings = Record<string, string>;
const filters = (over: Record<string, Strings> = {}) => ({
  shared: {} as Strings,
  pr: {} as Strings,
  view: {} as Strings,
  ...over,
});

const hiddenThree: HiddenPull[] = [
  {
    ...pr,
    number: 3,
    title: 'Beta',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    author: 'ann',
  },
  {
    ...pr,
    number: 4,
    title: 'Alpha',
    createdAt: '2026-03-01T00:00:00Z',
    updatedAt: '2026-03-01T00:00:00Z',
    author: 'bob',
  },
  {
    ...pr,
    number: 5,
    title: 'Gamma',
    createdAt: '2026-02-01T00:00:00Z',
    updatedAt: '2026-02-01T00:00:00Z',
    author: 'ann',
  },
];

async function groupOf(over: Record<string, Record<string, string>> = {}) {
  const page = draw({ hidden: hiddenThree });
  const state = filters(over);
  page.state.connect(page.refresh, undefined, { filters: () => state });
  page.state.sync(3);
  page.toggle().click();
  await vi.waitFor(() => expect(page.items().length).toBeGreaterThan(0));
  const titles = () =>
    page.items().map((row) =>
      row
        .querySelector('button.title')
        ?.textContent?.replace(/^#\d+\s*/, '')
        .trim(),
    );
  return { ...page, filters: state, titles };
}

for (const width of [390, 768, 1280]) {
  test(`at ${width}px the toggle shows its state, the group a heading and each row a marker`, async () => {
    await browser.viewport(width, 900);
    const group = await groupOf();
    const background = () => getComputedStyle(group.toggle()).backgroundColor;
    expect(group.toggle().getAttribute('aria-pressed')).toBe('true');
    const on = background();
    group.toggle().click();
    flushSync();
    expect(group.toggle().getAttribute('aria-pressed')).toBe('false');
    expect(group.panel().hidden).toBe(true);
    expect(background()).not.toBe(on);

    group.toggle().click();
    flushSync();
    const heading = document.getElementById(
      'hidden-prs-heading',
    ) as HTMLElement;
    expect(heading.textContent?.trim()).toBe('Hidden (3)');
    expect(group.panel().getAttribute('role')).toBe('region');
    expect(group.panel().getAttribute('aria-labelledby')).toBe(heading.id);
    const rows = group.items();
    expect(rows).toHaveLength(3);
    for (const row of rows)
      expect(row.querySelector('.hidden-chip')?.textContent).toBe('Hidden');

    const result = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(result.violations).toEqual([]);
  });

  test(`at ${width}px the group follows the page's filters and sort`, async () => {
    await browser.viewport(width, 900);
    const group = await groupOf();
    // The server's order, as the page shows it with no sort chosen.
    expect(group.titles()).toEqual(['Beta', 'Alpha', 'Gamma']);

    group.filters.view.sort = 'created';
    group.state.refilter();
    await vi.waitFor(() =>
      expect(group.titles()).toEqual(['Alpha', 'Gamma', 'Beta']),
    );

    group.filters.shared.author = 'hub:ann';
    group.state.refilter();
    await vi.waitFor(() => expect(group.titles()).toEqual(['Gamma', 'Beta']));
    expect(
      document.getElementById('hidden-prs-heading')?.textContent?.trim(),
    ).toBe('Hidden (2)');
    // The toggle still counts every hidden one.
    expect(group.toggle().textContent?.trim()).toBe('3 hidden');

    group.filters.shared.title = 'nothing like it';
    group.state.refilter();
    await vi.waitFor(() => expect(group.titles()).toEqual([]));
    expect(
      document.querySelector<HTMLElement>('.hidden-prs-none')?.hidden,
    ).toBe(false);
  });
}

test('a re-render of the page that changes nothing leaves the group, and its focus, alone', async () => {
  const group = await groupOf();
  const restore = group
    .items()[1]
    ?.querySelector<HTMLElement>('button.hidden-prs-restore');
  expect(restore).toBeTruthy();
  restore?.focus();
  expect(document.activeElement).toBe(restore);
  const rows = group.items();

  // The page asks again on every render and every stream snapshot.
  for (let i = 0; i < 3; i++) group.state.refilter();
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(group.items()).toEqual(rows);
  expect(restore?.isConnected).toBe(true);
  expect(document.activeElement).toBe(restore);
});

test('a filter changed while the group is closed is applied the moment it opens', async () => {
  const group = await groupOf();
  group.toggle().click();
  flushSync();
  expect(group.state.open).toBe(false);

  group.filters.shared.author = 'hub:ann';
  group.state.refilter();
  // The read that comes with opening has not answered yet.
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  group.toggle().click();
  flushSync();
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(group.titles()).toEqual(['Beta', 'Gamma']);
});

const dialog = (holds: boolean) => ({
  holds: () => holds,
  fail: vi.fn(),
  close: vi.fn(async () => {}),
});

test('a hidden pull request that is only queued says Queued', async () => {
  const queued: HiddenPull = {
    ...pr,
    ci: 'pending',
    queuedOnly: true,
    checks: { passed: 0, running: 0, waiting: 2, failed: 0, queued: 2 },
  };
  const page = draw({ hidden: [queued] });

  page.state.setOpen(true);

  await vi.waitFor(() =>
    expect(page.items()[0]?.querySelector('.ci-word')?.textContent).toBe(
      'Queued',
    ),
  );
});

test('the toggle button shows only while something is hidden, with the count', () => {
  const page = draw();
  expect(page.toggle().hidden).toBe(true);

  page.state.sync(2);
  expect(page.toggle().hidden).toBe(false);
  expect(page.toggle().textContent?.trim()).toBe('2 hidden');
});

test('opening lists only the hidden ones, and nothing hidden closes it', async () => {
  const page = draw({ hidden: [pr] });
  page.state.sync(1);

  page.toggle().click();
  await vi.waitFor(() => expect(page.items()).toHaveLength(1));
  expect(page.toggle().getAttribute('aria-pressed')).toBe('true');
  expect(page.panel().hidden).toBe(false);
  expect(page.items()[0]?.textContent).toContain('o/r');
  expect(page.items()[0]?.textContent).toContain('#2');
  expect(page.items()[0]?.textContent).toContain('Two');

  page.state.sync(0);
  expect(page.panel().hidden).toBe(true);
  expect(page.toggle().getAttribute('aria-pressed')).toBe('false');
});

test('hiding posts, says so and focuses Undo, which restores', async () => {
  const page = draw();
  const open = dialog(true);

  await page.state.hide(pr, 7, open);
  expect(open.close).toHaveBeenCalledOnce();
  expect(page.posts[0]).toEqual({
    url: '/api/v1/pull-requests/hide',
    body: { forge: 'hub', fullName: 'o/r', number: 2, days: 7 },
  });
  expect(page.status().textContent).toContain('Hid PR #2 ‘Two’.');
  const undo = page.status().querySelector('button') as HTMLButtonElement;
  expect(document.activeElement).toBe(undo);

  undo.click();
  await vi.waitFor(() =>
    expect(page.status().textContent).toContain('Restored PR #2'),
  );
  expect(page.status().querySelector('button')).toBeNull();
  expect(page.refresh).toHaveBeenCalledTimes(2);
});

test('a refused hide is said in the open dialog, or else on the page', async () => {
  const page = draw({ status: 500 });
  const open = dialog(true);

  await page.state.hide(pr, undefined, open);
  expect(open.fail).toHaveBeenCalledWith(
    'Couldn’t hide PR #2 ‘Two’. Try again.',
  );
  expect(page.status().hidden).toBe(true);
  expect(open.close).not.toHaveBeenCalled();

  await page.state.hide(pr, undefined, dialog(false));
  expect(page.status().textContent).toContain('Couldn’t hide PR #2');
  expect(page.refresh).not.toHaveBeenCalled();
});

test('a name in the list opens that pull request, and Restore does not', async () => {
  const page = draw({ hidden: [pr] });
  const show = vi.fn();
  page.state.connect(page.refresh, show);
  page.state.sync(1);
  page.toggle().click();
  await vi.waitFor(() => expect(page.items()).toHaveLength(1));
  const row = page.items()[0] as Element;
  const name = row.querySelector<HTMLButtonElement>('button.title');
  const restore = row.querySelector<HTMLButtonElement>('.row-action');

  name?.click();
  expect(show).toHaveBeenCalledExactlyOnceWith(
    { ...pr, hidden: true },
    name?.id,
  );
  expect(name?.textContent).toContain('Two');
  expect(page.posts).toEqual([]);

  restore?.click();
  await vi.waitFor(() => expect(page.posts).toHaveLength(1));
  expect(show).toHaveBeenCalledOnce();
});

// The dialog's footer, as the page draws what it is handed.
function footerOf(page: ReturnType<typeof draw>, item: HiddenPull) {
  const host = document.body.appendChild(document.createElement('div'));
  const row = document.body.appendChild(document.createElement('button'));
  row.id = 'row-2';
  const close = vi.fn(async () => {});
  page.state.footer(item, {
    holds: () => true,
    close,
    rowId: row.id,
    render: ({ status, feedback, actions }) =>
      host.replaceChildren(
        ...[status, feedback, ...actions].filter((node) => node !== null),
      ),
  });
  return { host, row, close };
}

test('the dialog of a hidden one says so and restores it, never hides it', async () => {
  const page = draw();
  const { host, row, close } = footerOf(page, { ...pr, hidden: true });

  expect(host.textContent).toContain(
    'This pull request is hidden. Hidden until you restore it.',
  );
  const buttons = [...host.querySelectorAll('button')];
  expect(buttons.map((b) => b.textContent)).toEqual([
    'Restore this pull request',
  ]);

  buttons[0]?.click();
  await vi.waitFor(() => expect(document.activeElement).toBe(row));
  expect(page.posts[0]?.url).toBe('/api/v1/pull-requests/unhide');
  expect(close).toHaveBeenCalledOnce();
  expect(page.status().textContent).toContain('Restored PR #2');
});

test('a double click on the dialog’s Restore asks once', async () => {
  const page = draw();
  const { host, row } = footerOf(page, { ...pr, hidden: true });
  const button = host.querySelector('button');

  button?.click();
  button?.click();

  await vi.waitFor(() => expect(document.activeElement).toBe(row));
  expect(page.posts).toHaveLength(1);
});

test('a refused restore is said in the dialog, which stays open', async () => {
  const page = draw({ status: 500 });
  const { host, close } = footerOf(page, { ...pr, hidden: true });

  host.querySelector('button')?.click();
  await vi.waitFor(() =>
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'Couldn’t restore PR #2 ‘Two’. Try again.',
    ),
  );
  expect(document.activeElement).toBe(host.querySelector('button'));
  expect(close).not.toHaveBeenCalled();
});

test('one that is not hidden gets an empty footer', () => {
  const page = draw();
  expect(footerOf(page, pr).host.childElementCount).toBe(0);
});

// The open Hidden list follows what changes elsewhere (#6434).
function countReads() {
  let reads = 0;
  const answer = async () => {
    reads++;
    return Response.json({ pullRequests: [{ ...pr, hidden: true }] });
  };
  vi.stubGlobal('fetch', answer);
  return () => reads;
}

test('an open list is read again when the hidden count changes', async () => {
  const page = draw({ hidden: [pr] });
  page.state.sync(1);
  page.toggle().click();
  await vi.waitFor(() => expect(page.items()).toHaveLength(1));
  const reads = countReads();

  page.state.sync(1);
  expect(reads()).toBe(0);
  page.state.sync(2);
  await vi.waitFor(() => expect(reads()).toBe(1));
});

test('an open list is read again when the tab is shown, a closed one is not', async () => {
  const page = draw({ hidden: [pr] });
  page.state.sync(1);
  const reads = countReads();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(reads()).toBe(0);

  page.toggle().click();
  await vi.waitFor(() => expect(reads()).toBe(1));
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.waitFor(() => expect(reads()).toBe(2));

  page.toggle().click();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(reads()).toBe(2);
});

// "N hidden" is always drawn on Pull requests once the count is known (#5896):
// plain text at 0, the button that opens the list above it. Before the first
// answer nothing is drawn, so a page still loading doesn't claim 0.
test('"0 hidden" is plain text, drawn once the count is known', async () => {
  const page = draw({});
  expect(document.getElementById('hidden-prs-count')).toBeNull();
  page.state.sync(0);
  flushSync();
  const note = document.getElementById('hidden-prs-count');
  expect(note?.textContent?.trim()).toBe('0 hidden');
  expect(note?.closest('button')).toBeNull();
  expect(page.toggle().hidden).toBe(true);
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  });
  expect(result.violations).toEqual([]);

  page.state.sync(2);
  flushSync();
  expect(document.getElementById('hidden-prs-count')).toBeNull();
  expect(page.toggle().hidden).toBe(false);
  expect(page.toggle().textContent?.trim()).toBe('2 hidden');
});

test('the Bots and Releases views draw no "N hidden" at all', () => {
  for (const view of ['bots', 'releases'] as const) {
    const page = draw({}, view);
    page.state.sync(0);
    flushSync();
    expect(document.getElementById('hidden-prs-count')).toBeNull();
    for (const m of mounted.splice(0)) void unmount(m);
  }
});

// A Dependabot or Renovate pull request can't be hidden, so the Bots view
// has nothing to show (#7345).
test('the Bots view has no hidden toggle', () => {
  const { toggleExists } = draw({}, 'bots');
  expect(toggleExists()).toBe(false);
});

// The Releases view lists release pull requests and offers no hiding, so the
// toggle stays off it however many pull requests are hidden (#8131), and the
// Pull requests view keeps it.
for (const view of ['releases', 'pulls'] as const) {
  test(`the ${view} view ${view === 'pulls' ? 'keeps' : 'has no'} hidden toggle and passes axe`, async () => {
    const page = draw({ hidden: [pr] }, view);
    page.state.sync(1);
    flushSync();
    expect(page.toggleExists()).toBe(view === 'pulls');
    const result = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(result.violations).toEqual([]);
  });
}

// #7403: a hidden row always names its forge, even when the hidden ones all
// come from one forge and the board shows two.
test('a lone hidden row from one forge still shows its forge', async () => {
  const page = draw({ hidden: [pr] });
  page.state.sync(1);
  page.toggle().click();
  await vi.waitFor(() => expect(page.items()).toHaveLength(1));
  expect(page.items()[0]?.querySelector('.forge-badge')).not.toBeNull();
});

// #7403: the chip is made with createElement, so a style that waits for
// Svelte's scoping class never reaches it. Measured on computed style.
for (const theme of ['light', 'dark']) {
  test(`in the ${theme} theme the hidden group is drawn as designed`, async () => {
    document.documentElement.dataset.theme = theme;
    const soon = new Date(Date.now() + 4.5 * 86_400_000).toISOString();
    const page = draw({
      hidden: [pr, { ...pr, number: 3, hiddenUntil: soon }],
    });
    page.state.sync(2);
    page.state.refilter(3);
    page.toggle().click();
    await vi.waitFor(() => expect(page.items()).toHaveLength(2));
    const [forever, timed] = page.items() as Element[];
    const chip = forever?.querySelector('.hidden-chip') as HTMLElement;
    expect(chip.textContent).toBe('Hidden');
    expect(timed?.querySelector('.hidden-chip')?.textContent).toBe(
      'Hidden · back in 5 days',
    );
    // First on the label line, after the title.
    expect(chip.previousElementSibling?.classList.contains('title')).toBe(true);
    expect(chip.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const colour = (value: string) => {
      const probe = document.body.appendChild(document.createElement('span'));
      probe.style.color = `var(${value})`;
      const got = getComputedStyle(probe).color;
      probe.remove();
      return got;
    };
    const chipStyle = getComputedStyle(chip);
    expect(chipStyle.fontSize).toBe('10.5px');
    expect(chipStyle.color).toBe(colour('--ink'));
    expect(chipStyle.borderTopWidth).toBe('1px');
    expect(chipStyle.borderTopStyle).toBe('solid');
    expect(
      getComputedStyle(forever?.querySelector('button.title') as Element).color,
    ).toBe(colour('--ink-2'));
    const restore = getComputedStyle(
      forever?.querySelector('.hidden-prs-restore') as Element,
    );
    expect(restore.backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(restore.borderTopStyle).toBe('solid');
    expect(restore.borderTopColor).toBe(colour('--accent'));
    expect(
      document.querySelector('.hidden-prs-open')?.textContent?.trim(),
    ).toBe('Open (3)');
    expect(
      document
        .querySelector('.hidden-heading-icon')
        ?.getAttribute('aria-hidden'),
    ).toBe('true');

    const result = await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    });
    expect(result.violations).toEqual([]);
    delete document.documentElement.dataset.theme;
  });
}

test('the Open strip shows only while the group does', async () => {
  const page = draw({ hidden: [pr] });
  const strip = () => document.querySelector('.hidden-prs-open') as HTMLElement;
  expect(strip().hidden).toBe(true);
  page.state.sync(1);
  page.toggle().click();
  await vi.waitFor(() => expect(strip().hidden).toBe(false));
  page.toggle().click();
  flushSync();
  expect(strip().hidden).toBe(true);
});

// #7403: on a wide list the author, CI and action columns of the group start
// where the open rows' do, though each list is its own grid.
test('at 1280px the group lines up with the open rows', async () => {
  await browser.viewport(1280, 900);
  const region = document.body.appendChild(document.createElement('div'));
  region.className = 'list-region';
  const open = region.appendChild(document.createElement('div'));
  open.id = 'pr-rows';
  const wrap = document.createElement('div');
  region.append(wrap);
  wrap.append(open);
  const page = draw({
    hidden: [pr],
  });
  const short = {
    ...pr,
    number: 7,
    repo: 'acme/a-repository-with-a-very-long-name',
    hiddenUntil: undefined,
  };
  const rows = createHiddenRows(open);
  const noop = { restore() {}, open() {} };
  rows.draw([short as HiddenPull], noop, { oneLine: true, phone: false });
  page.state.sync(1);
  page.toggle().click();
  await vi.waitFor(() => expect(page.items()).toHaveLength(1));
  // Stand in for content that sizes the open list's columns differently.
  open.style.gridTemplateColumns = '120px 1fr 190px 150px 150px 150px 40px';
  page.state.refilter(1);
  const left = (row: Element, selector: string) =>
    (row.querySelector(selector) as HTMLElement).getBoundingClientRect().left;
  await vi.waitFor(() => {
    const hiddenRow = page.items()[0] as Element;
    const openRow = open.querySelector('.row') as Element;
    for (const cell of ['button.title', '.hidden-prs-restore', '.go'])
      expect(left(hiddenRow, cell)).toBe(left(openRow, cell));
  });
  rows.destroy();
  region.remove();
});

test('the opened group holds a placeholder while the hidden ones are read', async () => {
  const page = draw();
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  page.state.sync(2);
  page.toggle().click();
  flushSync();
  expect(page.panel().getAttribute('aria-busy')).toBe('true');
  expect(
    page.panel().querySelector('[data-testid="list-skeleton"]'),
  ).toBeTruthy();
  await vi.waitFor(() =>
    expect(page.panel().textContent).toContain('Loading hidden pull requests…'),
  );
});

test('a hidden list that cannot be read drops its placeholder', async () => {
  const page = draw();
  vi.stubGlobal('fetch', async () => new Response(null, { status: 500 }));
  page.state.sync(2);
  page.toggle().click();
  flushSync();
  await vi.waitFor(() =>
    expect(page.panel().getAttribute('aria-busy')).toBeNull(),
  );
  expect(
    page.panel().querySelector('[data-testid="list-skeleton"]'),
  ).toBeNull();
});
