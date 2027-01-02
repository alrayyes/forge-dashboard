import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, commands, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { detailsCache } from '#lib/data/details-cache.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import Bots from './bots/+page.svelte';
import PullRequests from './pull-requests/+page.svelte';

// Hide one pull request, with Undo and a Hidden list (#841). The server owns
// the hiding (POST /api/v1/pull-requests/hide, /unhide, and
// `hiddenPullRequests` plus `includeHidden` on the dashboard), so the real
// Pull requests and Bots pages are mounted over a stand-in server here: it
// keeps the hidden set and answers the way the real one does.
// Moved whole from tests/hide-pull-request.spec.ts (#5931): the page reads the
// dashboard and posts the request, so the component proves the same things.
// https://github.com/alrayyes/forge-dashboard/issues/841

type Hidden = { until: string | null };

const table = generated as { forges: Record<string, object> };
type Posted = { path: string; body: Record<string, unknown> };

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    // Higher numbers are newer, so row 0 is the highest number.
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
    allowedActions: [
      { action: 'merge' },
      { action: 'auto_merge' },
      { action: 'close' },
    ],
    ...overrides,
  };
}

const PRS = [makePR(3), makePR(2), makePR(1)];

const realFetch = window.fetch;
let unstubbed: string[] = [];
let posts: Posted[] = [];
let hidden = new Map<number, Hidden>();
let pulls = PRS;
// The re-read of every forge is never answered (#6431).
let rereadHeld = false;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const dashboard = (includeHidden: boolean) =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: pulls
      .filter((p) => includeHidden || !hidden.has(p.number))
      .map((p) => {
        const h = hidden.get(p.number);
        if (!h) return p;
        return {
          ...p,
          hidden: true,
          ...(h.until ? { hiddenUntil: h.until } : {}),
        };
      }),
    issues: [],
    hiddenPullRequests: hidden.size,
  });

function serve(url: URL, init?: RequestInit): Promise<Response> {
  const path = url.pathname;
  if (path === '/api/v1/pull-requests/hide') {
    const body = JSON.parse(String(init?.body));
    posts.push({ path: 'hide', body });
    const until = body.days
      ? new Date(Date.now() + body.days * 86_400_000).toISOString()
      : null;
    hidden.set(body.number, { until });
    return Promise.resolve(new Response(null, { status: 204 }));
  }
  if (path === '/api/v1/pull-requests/unhide') {
    const body = JSON.parse(String(init?.body));
    posts.push({ path: 'unhide', body });
    hidden.delete(body.number);
    return Promise.resolve(new Response(null, { status: 204 }));
  }
  if (path === '/api/v1/dashboard/refresh' && rereadHeld)
    return new Promise<Response>(() => {});
  if (path === '/api/v1/dashboard' || path === '/api/v1/dashboard/refresh')
    return Promise.resolve(
      json(dashboard(url.searchParams.get('includeHidden') === 'true')),
    );
  // The page tells the server which rows its stream should follow.
  if (path === '/api/v1/dashboard/stream/watch')
    return Promise.resolve(new Response(null, { status: 204 }));
  if (path === '/api/v1/status')
    return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
  if (path === '/api/v1/settings/filter-state')
    return Promise.resolve(json({}));
  // A description no case here reads.
  if (path === '/api/v1/pull-requests/details')
    return Promise.resolve(json({ error: 'not found' }, 404));
  unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
  return Promise.resolve(json({ error: 'not stubbed' }, 404));
}

// Stands in for the dashboard stream, so a test sends a subject event when it
// wants one. Nothing is sent otherwise: the page draws what the reads answer.
const streams = new Set<FakeSource>();
class FakeSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, ((event: { data?: string }) => void)[]>();
  constructor() {
    streams.add(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
      this.dispatch('open', {});
    });
  }
  addEventListener(type: string, fn: (event: { data?: string }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener() {}
  dispatch(type: string, event: { data?: string }) {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  close() {
    this.readyState = 2;
    streams.delete(this);
  }
}

// A subject event is applied to the snapshot the page holds.
function renameThree() {
  const data = JSON.stringify({
    kind: 'pullRequest',
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 3,
    pullRequest: { ...PRS[0], title: 'Renamed three' },
  });
  expect(streams.size).toBeGreaterThan(0);
  for (const source of streams) source.dispatch('subject', { data });
}

const scheme = (value: 'light' | 'dark') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

beforeEach(async () => {
  clearState();
  resetDashboardRead();
  detailsCache.clear();
  teachShippedForges();
  posts = [];
  hidden = new Map();
  pulls = PRS;
  rereadHeld = false;
  vi.stubGlobal('EventSource', FakeSource);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    serve(
      new URL(String(input), window.location.origin),
      init,
    )) as typeof fetch;
  await page.viewport(1280, 720);
});

afterEach(async () => {
  openDialogElement()?.close();
  // Before the real fetch is back, so a page that is still mounted asks the
  // stand-in and not the test server.
  await cleanup();
  vi.useRealTimers();
  // The check feed posts its watches one at a time, the last after the
  // unmount.
  await new Promise((resolve) => setTimeout(resolve, 50));
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  streams.clear();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const byId = (id: string) => document.getElementById(id);
const openDialogElement = () =>
  document.querySelector<HTMLDialogElement>('dialog.details-dialog[open]');
const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const rows = () => all('#pr-rows .row');
const listRows = () => all('#hidden-prs-list .row');
const titled = (list: HTMLElement[], title: string) =>
  list.filter((row) => row.textContent?.includes(title));
const rowsOf = (title: string) => titled(rows(), title).length;
const text = (element: Element | null | undefined) =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const shown = (element: Element | null | undefined) =>
  !!element &&
  element.checkVisibility({ visibilityProperty: true }) &&
  element.getBoundingClientRect().width > 0;
const press = (element: Element | null | undefined) => {
  if (!element) throw new Error('nothing to press');
  return page.elementLocator(element).click();
};
const toggle = () => byId('hidden-prs-toggle');
const status = () => byId('hide-status');
const statusButton = (name: string) =>
  page.elementLocator(status() as HTMLElement).getByRole('button', { name });

const count = (read: () => unknown[]) => expect.poll(() => read().length);

// Two rendered frames: a handler that was going to change the DOM has done so.
const settle = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

async function open(
  initial: Record<number, Hidden> = {},
  { prs = PRS, view = PullRequests, ready = true } = {},
) {
  hidden = new Map(Object.entries(initial).map(([n, h]) => [Number(n), h]));
  pulls = prs;
  await render(view);
  if (ready) await expect.poll(() => rows().length).toBeGreaterThan(0);
  await document.fonts.ready;
}

const dialog = () =>
  page.getByRole('dialog', { name: /^Pull request details/ });
const inDialog = (name: string | RegExp) =>
  dialog().getByRole('button', { name });
const footerHides = () =>
  page
    .elementLocator(
      openDialogElement()?.querySelector('.details-footer') as HTMLElement,
    )
    .getByRole('button', { name: /^Hide/ });

// Opens the dialog of the row with this title, where the Hide items are.
async function openDialog(title: string) {
  await expect.poll(() => rowsOf(title)).toBe(1);
  await page
    .elementLocator(titled(rows(), title)[0] as HTMLElement)
    .getByRole('button', { name: /^#\d+ / })
    .click();
  await expect.element(dialog()).toBeVisible();
}

async function chooseFromMenu(name: string) {
  await dialog().getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name }).click();
}

async function hide(title: string, item = 'Hide this pull request') {
  await openDialog(title);
  await chooseFromMenu(item);
}

const restoreInList = async (title: string) => {
  await expect.poll(() => titled(listRows(), title).length).toBe(1);
  await page
    .elementLocator(titled(listRows(), title)[0] as HTMLElement)
    .getByRole('button', { name: /Restore/ })
    .click();
};

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const violations = async () =>
  (await axe.run(document.body, { runOnly: { type: 'tag', values: TAGS } }))
    .violations;

describe('hiding one pull request (#841)', () => {
  test('a Dependabot pull request has no Hide buttons in its dialog (#7345)', async () => {
    await open(
      {},
      {
        prs: [makePR(2, { author: 'dependabot[bot]', kind: 'dependency' })],
        view: Bots,
      },
    );
    await openDialog('Pull request 2');

    // Hide lives in the ⋯ menu beside Close (#7282), which a dependency
    // pull request doesn't get at all. Wait for the footer first, or both
    // checks pass before it is drawn.
    await expect.element(inDialog(/^Close/).first()).toBeVisible();
    await settle();
    expect(footerHides().elements()).toHaveLength(0);
    expect(inDialog('More actions').elements()).toHaveLength(0);
  });

  test('the ⋯ menu beside Close offers Hide this pull request and Hide for 7 days, and the footer none', async () => {
    await open();
    await openDialog('Pull request 2');
    await count(() => footerHides().elements()).toBe(0);

    await dialog().getByRole('button', { name: 'More actions' }).click();
    await expect
      .element(page.getByRole('menuitem', { name: 'Hide this pull request' }))
      .toBeVisible();
    await expect
      .element(page.getByRole('menuitem', { name: 'Hide for 7 days' }))
      .toBeVisible();
  });

  test('Hide posts for that pull request with no days, and the row leaves at once', async () => {
    await open();
    await hide('Pull request 2');

    await expect.poll(() => rowsOf('Pull request 2')).toBe(0);
    expect(posts).toEqual([
      {
        path: 'hide',
        body: {
          forge: 'github',
          fullName: 'alrayyes/forge-dashboard',
          number: 2,
        },
      },
    ]);
  });

  test('Hide for 7 days posts days: 7', async () => {
    await open();
    await hide('Pull request 2', 'Hide for 7 days');

    await expect.poll(() => rowsOf('Pull request 2')).toBe(0);
    expect(posts[0]?.body.days).toBe(7);
  });

  test('a status message says what was hidden and has a focusable Undo, and it does not go away', async () => {
    // Faked before the page mounts, so its timers run on the fake clock and
    // the test moves time instead of sleeping (#1378).
    vi.useFakeTimers({
      shouldAdvanceTime: true,
      toFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'Date',
      ],
    });
    await open();
    await hide('Pull request 2');

    await expect.poll(() => status()?.getAttribute('role')).toBe('status');
    await expect
      .poll(() => text(status()))
      .toContain('Hid PR #2 ‘Pull request 2’.');
    const undo = statusButton('Undo');
    (undo.element() as HTMLElement).focus();
    expect(document.activeElement).toBe(undo.element());

    // Longer than a toast lives (6 s): this message is not a toast and stays.
    // This moves page timers only: a removal driven by a CSS animation or by a
    // server push would not be caught by it.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(text(status())).toContain('Hid PR #2');
  });

  test('Undo keeps focus when it is focused the moment the message appears (#4748)', async () => {
    await open();
    await openDialog('Pull request 2');
    // Focuses Undo in the same task that draws it, the earliest anything can:
    // the dialog's own handback of focus, which runs from its "close" event,
    // must not take it away afterwards.
    const line = status() as HTMLElement;
    new MutationObserver((_records, observer) => {
      const button = line.querySelector('button');
      if (!button) return;
      button.focus();
      observer.disconnect();
    }).observe(line, { childList: true });
    await chooseFromMenu('Hide this pull request');
    const undo = statusButton('Undo');
    await expect.element(undo).toBeVisible();
    await settle();

    expect(document.activeElement).toBe(undo.element());
  });

  test('Undo brings the row back', async () => {
    await open();
    await hide('Pull request 2');
    await expect.poll(() => rowsOf('Pull request 2')).toBe(0);

    await statusButton('Undo').click();

    await expect.poll(() => rowsOf('Pull request 2')).toBe(1);
    expect(posts.map((p) => p.path)).toEqual(['hide', 'unhide']);
    await expect.poll(() => text(status())).toContain('Restored PR #2');
  });

  test('with nothing hidden "0 hidden" is plain text, not a button', async () => {
    await open();

    await expect.poll(() => text(byId('hidden-prs-count'))).toBe('0 hidden');
    expect(shown(toggle())).toBe(false);
    expect(
      page.getByRole('button', { name: /hidden/ }).elements(),
    ).toHaveLength(0);
  });

  test('hiding turns "0 hidden" into an "N hidden" button, counting what the server counts', async () => {
    await open();
    await hide('Pull request 2');

    await expect.poll(() => text(toggle())).toBe('1 hidden');
  });
});

describe('the Hidden list (#841)', () => {
  const in6Days = () => new Date(Date.now() + 5.2 * 86_400_000).toISOString();

  test('opens a list with repo, number, title and when each comes back', async () => {
    await open({ 1: { until: null }, 2: { until: in6Days() } });
    await press(toggle());

    await count(listRows).toBe(2);
    const [forever] = titled(listRows(), 'Pull request 1');
    expect(text(forever)).toContain('alrayyes/forge-dashboard');
    expect(text(forever)).toContain('#1');
    expect(text(forever?.querySelector('.hidden-chip'))).toBe('Hidden');
    expect(text(titled(listRows(), 'Pull request 2')[0])).toContain(
      'Hidden · back in 6 days',
    );
  });

  test('the toggle says whether the group is shown', async () => {
    await open({ 1: { until: null } });
    await expect
      .poll(() => toggle()?.getAttribute('aria-pressed'))
      .toBe('false');

    await press(toggle());

    await expect
      .poll(() => toggle()?.getAttribute('aria-pressed'))
      .toBe('true');
  });

  test('showing the group leaves the main count and the bulk actions alone, and hiding it returns the list', async () => {
    // All three are out of date, so each would count toward Update all.
    const behind = {
      behind: true,
      allowedActions: [{ action: 'update_branch' }],
    };
    await open(
      { 1: { until: null } },
      { prs: [3, 2, 1].map((n) => makePR(n, behind)) },
    );
    await count(rows).toBe(2);
    const resultCount = () => byId('result-count')?.textContent ?? '';
    const before = resultCount();
    const updateAll = (n: number) =>
      page.getByRole('button', { name: `Update all (${n})` });
    await expect.element(updateAll(2)).toBeVisible();
    const main = rows().map((row) => row.textContent);

    await press(toggle());
    await count(listRows).toBe(1);

    // The page draws its list again, as it does on every stream snapshot.
    const filter = page.elementLocator(byId('title-filter') as HTMLElement);
    await filter.fill('Pull request');
    await count(rows).toBe(2);
    await expect.poll(resultCount).toContain('2');
    await expect.element(updateAll(2)).toBeVisible();
    await filter.fill('');
    await expect.poll(resultCount).toBe(before);
    expect(updateAll(3).elements()).toHaveLength(0);

    await press(toggle());
    await expect.poll(() => shown(byId('hidden-prs-panel'))).toBe(false);
    expect(rows().map((row) => row.textContent)).toEqual(main);
    expect(resultCount()).toBe(before);
  });

  test('Restore posts for that pull request and the row returns', async () => {
    await open({ 1: { until: null } });
    expect(rowsOf('Pull request 1')).toBe(0);
    await press(toggle());

    await restoreInList('Pull request 1');

    await expect.poll(() => rowsOf('Pull request 1')).toBe(1);
    expect(posts).toEqual([
      {
        path: 'unhide',
        body: {
          forge: 'github',
          fullName: 'alrayyes/forge-dashboard',
          number: 1,
        },
      },
    ]);
  });

  test('restoring the last one removes the link', async () => {
    await open({ 1: { until: null } });
    await press(toggle());
    await restoreInList('Pull request 1');

    await expect.poll(() => shown(toggle())).toBe(false);
  });

  test('a Restore button names the pull request it restores', async () => {
    await open({ 1: { until: null } });
    await press(toggle());

    await expect
      .element(
        page.getByRole('button', { name: 'Restore PR #1 ‘Pull request 1’' }),
      )
      .toBeVisible();
  });
});

describe('opening a hidden pull request (#6268)', () => {
  const entry = () =>
    page
      .elementLocator(byId('hidden-prs-list') as HTMLElement)
      .getByRole('button', { name: /#1 Pull request 1$/ });

  for (const width of [390, 768, 1280]) {
    test(`Enter opens its dialog and closing returns to the entry, at ${width}px`, async () => {
      await page.viewport(width, 900);
      await open({ 1: { until: null } });
      await press(toggle());
      await expect.element(entry()).toBeVisible();
      expect(await violations()).toEqual([]);

      (entry().element() as HTMLElement).focus();
      await userEvent.keyboard('{Enter}');

      await expect
        .poll(() => text(openDialogElement()))
        .toContain('This pull request is hidden.');
      await expect.element(inDialog('Restore this pull request')).toBeVisible();
      expect(inDialog(/^Hide/).elements()).toHaveLength(0);
      // Focus is not on Restore, so a second Enter restores nothing.
      await expect.poll(() => document.activeElement).toBe(openDialogElement());
      await userEvent.keyboard('{Enter}');
      await settle();
      expect(await violations()).toEqual([]);

      await userEvent.keyboard('{Escape}');
      await expect.poll(openDialogElement).toBeNull();
      await expect.poll(() => document.activeElement).toBe(entry().element());
      expect(posts).toEqual([]);
    });
  }

  test('Restore in the dialog restores it, closes and focuses its row', async () => {
    await open({ 1: { until: null } });
    await press(toggle());
    await entry().click();

    await inDialog('Restore this pull request').click();

    await expect.poll(openDialogElement).toBeNull();
    await expect
      .poll(() => document.activeElement)
      .toBe(
        titled(rows(), 'Pull request 1')[0]?.querySelector('button.title') ??
          'no row yet',
      );
    expect(posts.map((p) => p.path)).toEqual(['unhide']);
  });
});

describe('hiding is accessible (#841)', () => {
  test('the menu items, the status message and the Hidden list have no axe violations (light and dark)', async () => {
    const inBothSchemes = async () => {
      for (const value of ['light', 'dark'] as const) {
        await scheme(value);
        expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(
          value === 'dark',
        );
        expect(await violations()).toEqual([]);
      }
    };
    // One mount, as in the test below, so no second mount paints the first
    // one's kept snapshot (#8734).
    await open({ 1: { until: null } });
    await openDialog('Pull request 2');

    await inBothSchemes();

    await chooseFromMenu('Hide this pull request');
    await press(toggle());
    await count(listRows).toBe(2);

    await inBothSchemes();
  });

  test('the "N hidden" switch has no axe violations at 768px (light and dark)', async () => {
    await page.viewport(768, 900);
    // One mount for both schemes. A second one in the same test can paint the
    // first one's kept snapshot, without the row it hid, and then has only one
    // poll to cover the mount and the first answer (#8734).
    await open({ 1: { until: null } });
    await hide('Pull request 2');
    // Pull request 1 was hidden already, so the settled count is 2. "1 hidden"
    // is only the count before the Hide has been answered.
    await expect.poll(() => text(toggle())).toBe('2 hidden');
    expect(toggle()?.getAttribute('aria-pressed')).toBe('false');
    for (const value of ['light', 'dark'] as const) {
      await scheme(value);
      expect(await violations()).toEqual([]);
    }
  });

  test('the Undo, toggle and Restore targets are at least 24px', async () => {
    await open({ 1: { until: null } });
    await hide('Pull request 2');
    await press(toggle());
    await count(listRows).toBe(2);

    const targets = [
      statusButton('Undo').element(),
      toggle() as HTMLElement,
      page
        .elementLocator(byId('hidden-prs-list') as HTMLElement)
        .getByRole('button', { name: /Restore/ })
        .elements()[0] as Element,
    ];
    for (const target of targets) {
      const box = target.getBoundingClientRect();
      expect(box.width).toBeGreaterThanOrEqual(24);
      expect(box.height).toBeGreaterThanOrEqual(24);
    }
  });
});

// #6431: the row follows the server's answer to the Hide or Restore, not the
// re-read of every forge that comes after it.
describe('hiding while the re-read has not answered (#6431)', () => {
  const nHidden = () => page.getByRole('button', { name: /^\d+ hidden/ });
  const restore = (number: number) =>
    page.getByRole('button', {
      name: new RegExp(`^Restore.*#${number}`),
    });

  test('the row leaves, and Undo brings it back where it was', async () => {
    await open();
    rereadHeld = true;
    await hide('Pull request 2');

    await count(rows).toBe(2);
    const undo = () => status()?.querySelector('button');
    await expect.poll(() => document.activeElement === undo()).toBe(true);
    await press(undo());

    await count(rows).toBe(3);
    await expect.poll(() => text(rows()[1])).toContain('Pull request 2');
  });

  test('Restore from the Hidden list brings the row back', async () => {
    await open({ 2: { until: null } });
    rereadHeld = true;
    await nHidden().click();
    await restore(2).click();

    await count(rows).toBe(3);
    await expect.poll(() => text(rows()[1])).toContain('Pull request 2');
  });

  test('a hidden row stays away when another one changes', async () => {
    await open();
    rereadHeld = true;
    await hide('Pull request 2');
    await count(rows).toBe(2);

    renameThree();
    await commands.parkPointer();

    await expect.poll(() => rowsOf('Renamed three')).toBe(1);
    await count(rows).toBe(2);
    await expect
      .element(page.getByRole('button', { name: /^1 hidden/ }))
      .toBeVisible();
  });

  test('a restored row stays when another one changes', async () => {
    await open({ 2: { until: null } });
    rereadHeld = true;
    await nHidden().click();
    await restore(2).click();
    await count(rows).toBe(3);

    renameThree();
    await commands.parkPointer();

    await expect.poll(() => rowsOf('Renamed three')).toBe(1);
    await count(rows).toBe(3);
  });

  test('a restored dependency pull request stays off this list', async () => {
    await open(
      { 4: { until: null } },
      { prs: [...PRS, makePR(4, { kind: 'dependency' })] },
    );
    await count(rows).toBe(3);
    rereadHeld = true;
    await nHidden().click();
    await restore(4).click();

    await expect.poll(() => text(status())).toContain('Restored');
    await expect.poll(() => nHidden().elements().filter(shown)).toEqual([]);
    await count(rows).toBe(3);
  });
});
