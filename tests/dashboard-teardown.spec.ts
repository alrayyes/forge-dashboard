import { expect, type Page } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Leaving the dashboard stops what it started (#6994): a second visit leaves
// nothing more behind on the window or the document than the first one did.

declare global {
  interface Window {
    stillRunning: () => Record<string, number>;
  }
}

// Counts what is live: listeners on the targets that outlast a page,
// observers not disconnected, intervals not cleared, streams not closed.
function watch() {
  const listeners = new Map<string, Set<unknown>>();
  const observers = new Set<object>();
  const intervals = new Set<unknown>();
  const streams = new Set<EventSource>();
  const nameOf = (target: unknown) => {
    if (target === window) return 'window';
    if (target === document) return 'document';
    if (target === document.fonts) return 'fonts';
    return null;
  };

  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, options) {
    const name = nameOf(this);
    const signal = typeof options === 'object' ? options.signal : undefined;
    if (name && fn && !signal?.aborted) {
      const key = `${name} ${type}`;
      const set = listeners.get(key) ?? new Set();
      listeners.set(key, set.add(fn));
      if (signal) add.call(signal, 'abort', () => set.delete(fn));
    }
    add.call(this, type, fn, options);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, options) {
    const name = nameOf(this);
    if (name) listeners.get(`${name} ${type}`)?.delete(fn);
    remove.call(this, type, fn, options);
  };

  for (const Observer of [MutationObserver, ResizeObserver]) {
    const { observe, disconnect } = Observer.prototype;
    Observer.prototype.observe = function (
      this: MutationObserver & ResizeObserver,
      ...args: [Element]
    ) {
      observers.add(this);
      observe.apply(this, args);
    };
    Observer.prototype.disconnect = function (
      this: MutationObserver & ResizeObserver,
    ) {
      observers.delete(this);
      disconnect.call(this);
    };
  }

  const every = window.setInterval.bind(window);
  const clear = window.clearInterval.bind(window);
  window.setInterval = ((...args: Parameters<typeof every>) => {
    const id = every(...args);
    intervals.add(id);
    return id;
  }) as typeof window.setInterval;
  window.clearInterval = (id) => {
    intervals.delete(id);
    clear(id);
  };

  window.EventSource = class extends EventSource {
    constructor(url: string | URL, init?: EventSourceInit) {
      super(url, init);
      streams.add(this);
    }
    close() {
      streams.delete(this);
      super.close();
    }
  };

  // Only the long ones: a zero-delay hop is over before anyone can leave.
  const timeouts = new Set<unknown>();
  const after = window.setTimeout.bind(window);
  const cancel = window.clearTimeout.bind(window);
  window.setTimeout = ((fn: () => void, ms?: number) => {
    if (!ms || ms < 5000) return after(fn, ms);
    const id: number = after(() => {
      timeouts.delete(id);
      fn();
    }, ms);
    timeouts.add(id);
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = (id) => {
    timeouts.delete(id);
    cancel(id);
  };

  window.stillRunning = () => {
    const counts: Record<string, number> = {
      observers: observers.size,
      intervals: intervals.size,
      streams: streams.size,
      timeouts: timeouts.size,
    };
    for (const [key, set] of listeners)
      if (set.size > 0) counts[key] = set.size;
    return counts;
  };
}

const PULL = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 1,
  title: 'Pull request 1',
  url: 'https://example.com/1',
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
};

async function serve(page: Page, snapshot: object) {
  for (const url of [
    '**/api/v1/dashboard',
    '**/api/v1/dashboard?*',
    '**/api/v1/dashboard/refresh*',
  ])
    await page.route(url, (route) => route.fulfill({ json: snapshot }));
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.addInitScript(watch);
}

const rows = (page: Page) => page.locator('#pr-rows, #issue-rows').first();

const awayAndBack = async (page: Page, path: string) => {
  await page.locator('a[href="/disclaimer.html"]').first().click();
  await expect(rows(page)).toHaveCount(0);
  const counts = await page.evaluate(() => window.stillRunning());
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expect(rows(page)).toBeAttached();
  return counts;
};

const PAGES = [
  '/pull-requests.html',
  '/issues.html',
  '/bots.html',
  '/releases.html',
];

for (const path of PAGES) {
  test(`leaving ${path} leaves no more running the third time`, async ({
    page,
  }) => {
    await serve(page, fullDashboard([PULL]));

    await page.goto(path);
    await expect(rows(page)).toBeAttached();
    const first = await awayAndBack(page, path);
    await awayAndBack(page, path);
    const third = await awayAndBack(page, path);

    expect(third).toEqual(first);
  });
}

test('leaving with Hidden open and a Merge armed leaves nothing more', async ({
  page,
}) => {
  const snapshot = { ...fullDashboard([PULL]), hiddenPullRequests: 1 };
  Object.assign(snapshot.pullRequests[0], {
    allowedActions: [{ action: 'merge' }, { action: 'close' }],
  });
  await serve(page, snapshot);

  await page.goto('/pull-requests.html');
  await expect(rows(page)).toBeAttached();
  const first = await awayAndBack(page, '/pull-requests.html');

  await page.locator('#hidden-prs-toggle').click();
  await page.locator('#pr-rows button.title').click();
  const dialog = page.locator('dialog[open]');
  await dialog.locator('button[id*="merge-arm-"]').click();
  await expect(dialog.locator('button[id*="merge-confirm-"]')).toBeVisible();
  // By history, not a link: a click elsewhere would disarm the Merge first.
  // Forward is the disclaimer awayAndBack came back from.
  await page.goForward();
  await expect(rows(page)).toHaveCount(0);
  const counts = await page.evaluate(() => window.stillRunning());

  expect(counts).toEqual(first);
});
