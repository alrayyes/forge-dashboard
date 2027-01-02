import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { pullRequestDetailsBody } from '../../../../tests/details-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetDashboardRead } from '../data/dashboard-read.svelte.js';
import {
  detailsCache,
  detailsPrefetcher,
  PREFETCH_DWELL_MS,
} from '../data/details-cache';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { dialogAxe } from '../dialogs/dialog-axe';
import Dashboard from './Dashboard.svelte';

// The dialog opens with what it read last and swaps in the fresh answer
// without moving any text (#4194). The real Dashboard is mounted over a
// stand-in server, with the app's styles. The server keeps no copy of its own
// (`cached=true` answers 404), so only the page's cache can supply a body
// before a live read answers. Moved whole from tests/pr-details-cache.spec.ts
// (#5931).

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;

const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const body = (text: string) => ({
  text,
  format: 'markdown',
  truncated: false,
  edited: false,
  reactions: noReactions,
});
const comment = (id: string) => ({
  id,
  author: { login: 'alice', avatarUrl: '' },
  createdAt: ago(120),
  updatedAt: null,
  ...body(`Comment ${id}`),
});
const details = (text: string, comments: unknown[] = []) =>
  pullRequestDetailsBody({
    description: body(text),
    comments,
    commentCount: comments.length,
    commentsTruncated: false,
    releaseNotes: null,
  });
const paragraphs = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix} paragraph ${i}`).join('\n\n');

const pr = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'Add structured logging',
  url: 'https://example.com/42',
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  // So the dialog has a footer to keep in place.
  allowedActions: [{ action: 'merge' }],
};
const issue = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 7,
  title: 'The page loses its place',
  url: 'https://example.com/issues/7',
  author: 'ryankes',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
};

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

type Answer = { status?: number; payload?: unknown };

// What the stand-in server answers, and what it has been asked.
const server = {
  pullRequests: [] as unknown[],
  issues: [] as unknown[],
  // Set by a test that answers detail reads at once rather than holding them.
  details: null as null | (() => Response),
  reads: 0,
  waiting: [] as ((a: Answer) => void)[],
  onClose: () => {},
};
let unstubbed: string[] = [];

function answer(url: URL): Promise<Response> | Response {
  const path = url.pathname;
  if (path === '/api/v1/dashboard' || path === '/api/v1/dashboard/refresh')
    return json(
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
        pullRequests: server.pullRequests,
        issues: server.issues,
        readIntervalSeconds: 30,
      }),
    );
  if (path === '/api/v1/status')
    return json({ phase: 'ready', version: 'dev' });
  if (path === '/api/v1/settings/filter-state') return json({});
  if (
    path === '/api/v1/pull-requests/details' ||
    path === '/api/v1/issues/details'
  ) {
    if (url.searchParams.get('cached') === 'true')
      return json({ error: 'nothing kept' }, 404);
    server.reads++;
    if (server.details) return server.details();
    return new Promise<Response>((resolve) => {
      server.waiting.push((a) =>
        resolve(json(a.payload ?? {}, a.status ?? 200)),
      );
    });
  }
  if (
    path === '/api/v1/issues/close' ||
    path === '/api/v1/pull-requests/close' ||
    path === '/api/v1/pull-requests/reopen'
  ) {
    server.onClose();
    return new Response(null, { status: 204 });
  }
  unstubbed.push(path);
  return json({ error: 'not stubbed' }, 404);
}

/** Answers the oldest held details read. */
async function reply(a: Answer) {
  await expect.poll(() => server.waiting.length).toBeGreaterThan(0);
  server.waiting.shift()?.(a);
}

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

const modal = () => document.querySelector('dialog[open]') as HTMLDialogElement;
const axeFor = dialogAxe(modal);

beforeEach(() => {
  clearState();
  resetDashboardRead();
  detailsCache.clear();
  teachShippedForges();
  Object.assign(server, {
    pullRequests: [pr],
    issues: [],
    details: null,
    reads: 0,
    waiting: [],
    onClose: () => {},
  });
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    return Promise.resolve(answer(new URL(url, window.location.origin)));
  }) as typeof fetch;
});

afterEach(async () => {
  vi.useRealTimers();
  // Closing hands focus back to the row's title, which starts a prefetch. Let
  // it fire here and answer it: left out, it would block the next test's
  // prefetch of the same row.
  modal()?.close();
  await new Promise((r) => setTimeout(r, PREFETCH_DWELL_MS + 50));
  for (const release of server.waiting) release({ status: 500 });
  axeFor.reset();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const rowsOf = (list: 'pr-rows' | 'issue-rows') =>
  document.querySelectorAll(`#${list} .row`);

async function draw(view: 'pulls' | 'issues' = 'pulls') {
  await render(Dashboard, { view });
  await expect
    .poll(() => rowsOf(view === 'pulls' ? 'pr-rows' : 'issue-rows').length)
    .toBe(1);
}

const trigger = () =>
  page.elementLocator(
    document.querySelector('#pr-rows .row button.title') as HTMLElement,
  );
const openIssue = () =>
  userEvent.click(
    document.querySelector('#issue-rows .row button.title') as HTMLElement,
  );
const dialog = () =>
  page.getByRole('dialog', { name: /^Pull request details/ });
const issueDialog = () => page.getByRole('dialog', { name: /^Issue details/ });
const text = () => modal()?.textContent ?? '';
const count = (selector: string) => modal().querySelectorAll(selector).length;
const rect = (selector: string) =>
  (modal().querySelector(selector) as HTMLElement).getBoundingClientRect();

async function shows(words: string) {
  await expect.poll(text).toContain(words);
}
async function pressEscape() {
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => modal()).toBeNull();
}
async function open() {
  await userEvent.click(trigger());
}
async function closeFromPill(d: ReturnType<typeof dialog>) {
  const pill = () =>
    modal().querySelector('#details-state-pill') as HTMLElement;
  await userEvent.click(pill());
  await userEvent.click(
    d.getByRole('menuitem', { name: /^Close (pull request|issue)$/ }),
  );
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 1366, height: 600 },
  { width: 375, height: 667 },
]) {
  const at = `${viewport.width}px`;
  const start = async () => {
    await page.viewport(viewport.width, viewport.height);
    await draw();
  };

  test(`first open shows header and status before the answer, then swaps without shifting them, ${at}`, async () => {
    await start();
    await open();

    await shows('Add structured logging');
    await expect.poll(() => count('.details-skeleton')).toBeGreaterThan(0);
    expect(await axeFor.clean()).toEqual([]);
    const header = rect('.details-header');
    const footer = rect('.details-footer');
    expect(footer.height).toBeGreaterThan(0);

    await reply({ payload: details('One short paragraph.') });
    await shows('One short paragraph.');
    const after = rect('.details-header');
    expect(Math.abs(after.y - header.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.height - header.height)).toBeLessThanOrEqual(1);
    // The footer stays where the skeleton left it for a body this short.
    expect(Math.abs(rect('.details-footer').y - footer.y)).toBeLessThanOrEqual(
      1,
    );
    expect(await axeFor.clean()).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  });

  test(`reopening shows the cached body at once and an equal answer changes no DOM, ${at}`, async () => {
    await start();
    const same = details('Same text.', [comment('c1')]);
    await open();
    await reply({ payload: same });
    await shows('Same text.');
    await pressEscape();

    await open();
    // The read is still out, and the body is already there.
    await shows('Same text.');
    await shows('Comment c1');
    expect(server.waiting.length).toBe(1);
    expect(count('.details-skeleton')).toBe(0);
    expect(await axeFor.clean()).toEqual([]);

    let changes = 0;
    const observer = new MutationObserver((list) => {
      changes += list.length;
    });
    observer.observe(modal().querySelector('.details-body') as Node, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    await reply({ payload: same });
    await new Promise((r) => setTimeout(r, 300));
    observer.disconnect();
    expect(changes).toBe(0);
    // Nothing changed, so nothing is announced either.
    expect(text()).not.toContain('Details updated.');
    expect(await axeFor.clean()).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  });

  test(`a changed answer swaps in and keeps what the reader is looking at in place, ${at}`, async () => {
    await start();
    const long = paragraphs('Old', 40);
    await open();
    await reply({ payload: details(long, [comment('c1')]) });
    await shows('Old paragraph 39');
    await pressEscape();

    await open();
    await shows('Old paragraph 39');
    // A phone, or a short window, has one scroll area for the whole sheet.
    const sheet = viewport.width <= 760 || viewport.height <= 500;
    const scroller = modal().querySelector(
      sheet ? '.details-scroll' : '.details-body',
    ) as HTMLElement;
    scroller.scrollTop = scroller.scrollHeight / 2;
    expect(scroller.scrollTop).toBeGreaterThan(0);
    const probe = () =>
      [...modal().querySelectorAll('.details-body p')]
        .find((p) => p.textContent === 'Old paragraph 20')
        ?.getBoundingClientRect().y ?? Number.NaN;
    const before = probe();
    const header = rect('.details-header');

    // New text above the reader, and a new comment below.
    await reply({
      payload: details(`${paragraphs('New', 6)}\n\n${long}`, [
        comment('c1'),
        comment('c2'),
      ]),
    });
    await shows('Comment c2');
    await shows('New paragraph 5');
    await expect.poll(() => Math.abs(probe() - before)).toBeLessThanOrEqual(1);
    expect(Math.abs(rect('.details-header').y - header.y)).toBeLessThanOrEqual(
      1,
    );
    await shows('Details updated.');
    expect(await axeFor.clean()).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  });

  test(`a failed refresh keeps the cached body and says it may be old, ${at}`, async () => {
    await start();
    await open();
    await reply({ payload: details('Kept text.') });
    await shows('Kept text.');
    await pressEscape();

    await open();
    await shows('Kept text.');
    expect(count('.details-older')).toBe(0);
    await reply({ status: 500, payload: { error: 'down' } });
    await expect.poll(() => count('.details-older')).toBe(1);
    await expect
      .element(
        page.elementLocator(modal().querySelector('.details-older') as Element),
      )
      .toBeVisible();
    expect(text()).toContain('Kept text.');
    expect(count('.details-error')).toBe(0);
    expect(await axeFor.clean()).toEqual([]);
    expect(await axeFor.contrastClean()).toEqual([]);
  });

  test(`reports no layout shift for the swap, ${at}`, async () => {
    await start();
    // The board has settled; only the dialog's own shifts count.
    await new Promise((r) => setTimeout(r, 500));
    let shifted = 0;
    const observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries() as (PerformanceEntry & {
        value: number;
        hadRecentInput: boolean;
      })[]) {
        if (!e.hadRecentInput) shifted += e.value;
      }
    });
    observer.observe({ type: 'layout-shift', buffered: false });
    // A shift within 500ms of input isn't counted, so each answer comes later.
    const unprompted = () => new Promise((r) => setTimeout(r, 600));

    await open();
    await unprompted();
    await reply({ payload: details('Short.') });
    await shows('Short.');
    await pressEscape();
    await open();
    await unprompted();
    await reply({ payload: details('Short.', [comment('c9')]) });
    await shows('Comment c9');
    await new Promise((r) => setTimeout(r, 200));
    observer.disconnect();
    expect(shifted).toBeLessThan(0.05);
  });
}

// The pointer events are dispatched rather than moved: a real hover waits on
// the browser, and that wait advances the fake clock by a varying amount.
const pointer = (type: 'pointerenter' | 'pointerleave') =>
  trigger().element().dispatchEvent(new PointerEvent(type));

// A prefetch timer already running is dropped first: the fake clearTimeout
// couldn't cancel it.
function holdClock() {
  detailsPrefetcher.leave();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  expect(server.reads).toBe(0);
}

test('reads after a 150ms dwell, not before it', async () => {
  await page.viewport(1280, 720);
  await draw();
  holdClock();
  pointer('pointerenter');
  vi.advanceTimersByTime(PREFETCH_DWELL_MS - 1);
  expect(server.reads).toBe(0);
  vi.advanceTimersByTime(1);
  expect(server.reads).toBe(1);
});

test('fires nothing for a pointer that crosses a row and moves on', async () => {
  await page.viewport(1280, 720);
  await draw();
  // The clock is held, so the pointer leaves inside the dwell however slow the
  // machine is.
  holdClock();
  pointer('pointerenter');
  pointer('pointerleave');
  vi.advanceTimersByTime(400);
  expect(server.reads).toBe(0);
});

test('a prefetched answer is on screen when the row is opened', async () => {
  await page.viewport(1280, 720);
  await draw();
  await userEvent.hover(trigger());
  await reply({ payload: details('Read early.') });
  await new Promise((r) => setTimeout(r, 100));
  await open();
  await shows('Read early.');
  // The dialog's own read is still out, so this body is the prefetched one.
  expect(server.waiting.length).toBe(1);
  expect(count('.details-skeleton')).toBe(0);
  await reply({ payload: details('Read early.') });
  expect(await axeFor.clean()).toEqual([]);
  expect(await axeFor.contrastClean()).toEqual([]);
});

// A 1x1 picture, served by the browser itself: an <img> load is not a fetch.
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test('a block with an image stays the same node when only a later paragraph changes', async () => {
  const session = cdp() as unknown as {
    send(method: string, params?: object): Promise<unknown>;
    on(event: string, listener: (e: { requestId: string }) => void): void;
    off(event: string, listener: (e: { requestId: string }) => void): void;
  };
  const serve = ({ requestId }: { requestId: string }) =>
    void session.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: 200,
      responseHeaders: [{ name: 'Content-Type', value: 'image/png' }],
      body: PNG,
    });
  session.on('Fetch.requestPaused', serve);
  await session.send('Fetch.enable', {
    patterns: [{ urlPattern: '*/api/v1/images*' }],
  });
  try {
    await page.viewport(1280, 720);
    await draw();
    const image = 'https://github.com/user-attachments/assets/shot';
    const shot = (last: string) => `![shot](${image})\n\nMiddle.\n\n${last}`;
    const img = () => modal().querySelector('img.md-image');
    await open();
    await reply({ payload: details(shot('Last one.')) });
    await expect.poll(() => img()?.className).toContain('md-image-loaded');
    await pressEscape();

    await open();
    await expect.poll(() => img()?.className).toContain('md-image-loaded');
    const kept = img();
    await reply({ payload: details(shot('Last two.')) });
    await shows('Last two.');
    expect(img()).toBe(kept);
  } finally {
    await session.send('Fetch.disable');
    session.off('Fetch.requestPaused', serve);
  }
});

test('closing an issue from the dialog drops what was remembered for it', async () => {
  await page.viewport(1280, 720);
  server.pullRequests = [];
  server.issues = [issue];
  let broken = false as boolean;
  server.details = () =>
    broken
      ? json({ error: 'down' }, 500)
      : json({ ...details('Old body.'), state: 'open' });
  await draw('issues');

  await openIssue();
  await shows('Old body.');
  broken = true;
  await closeFromPill(issueDialog());
  await shows('Closed');
  await pressEscape();

  await openIssue();
  // Nothing from before the close is shown as if it were current.
  await shows('Could not load');
  expect(text()).not.toContain('Old body.');
});

test('what the reader just did is not announced as an update', async () => {
  await page.viewport(1280, 720);
  server.pullRequests = [];
  server.issues = [issue];
  let closed = false;
  server.onClose = () => {
    closed = true;
  };
  server.details = () =>
    json({
      ...details(closed ? 'New body.' : 'Old body.'),
      state: closed ? 'closed' : 'open',
    });
  await draw('issues');

  await openIssue();
  await shows('Old body.');
  await closeFromPill(issueDialog());
  await shows('New body.');
  expect(text()).not.toContain('Details updated.');
});

test('closing and reopening a pull request from the dialog drops what was remembered for it', async () => {
  await page.viewport(1280, 720);
  server.pullRequests = [{ ...pr, allowedActions: [{ action: 'close' }] }];
  let broken = false as boolean;
  server.details = () =>
    broken ? json({ error: 'down' }, 500) : json(details('Old body.'));
  await draw();

  await open();
  await shows('Old body.');
  broken = true;
  await closeFromPill(dialog());
  await userEvent.click(dialog().getByRole('button', { name: 'Undo' }));
  await expect
    .poll(() => modal().querySelector('#details-state-pill')?.textContent)
    .toContain('Open');
  await pressEscape();

  await open();
  await shows('Could not load');
  expect(text()).not.toContain('Old body.');
});

test('a read already out when the reader closes the pull request is not remembered', async () => {
  await page.viewport(1280, 800);
  server.pullRequests = [{ ...pr, allowedActions: [{ action: 'close' }] }];
  await draw();
  await open();
  await reply({ payload: details('Old body.') });
  await shows('Old body.');
  await pressEscape();
  // The reopen shows the cached body while its refresh is still out.
  await open();
  await shows('Old body.');
  await closeFromPill(dialog());
  await userEvent.click(dialog().getByRole('button', { name: 'Undo' }));
  await expect
    .poll(() => modal().querySelector('#details-state-pill')?.textContent)
    .toContain('Open');
  // The refresh answers with what it read before the close.
  await reply({ payload: details('Read before the close.') });
  await shows('Read before the close.');
  await pressEscape();
  await open();
  await expect.element(dialog()).toBeVisible();
  // Its own read is out, so anything shown now was remembered.
  await expect.poll(() => server.waiting.length).toBeGreaterThan(0);
  await new Promise((r) => setTimeout(r, 200));
  expect(text()).not.toContain('Read before the close.');
});
