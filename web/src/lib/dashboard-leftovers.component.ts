import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import Dashboard from './Dashboard.svelte';

// Leaving the page must leave nothing of it running (#6994, criterion 2): no
// window or document listener, no interval and no observer. The page is
// mounted once in its loading state (fetch never answers), with every browser
// hook recorded, then unmounted. What only appears once data arrives is not
// covered here.

type Seen = {
  // Every listener added, whether it is still on its target.
  listeners: { what: string; live: () => boolean }[];
  // Every interval started, and the ones still running.
  started: number;
  running: Set<unknown>;
  // Every observer made, and the ones not yet disconnected.
  observers: { what: string; live: boolean }[];
};

function record(): Seen {
  const seen: Seen = {
    listeners: [],
    started: 0,
    running: new Set(),
    observers: [],
  };

  for (const [name, target] of [
    ['window', window],
    ['document', document],
  ] as const) {
    const add = target.addEventListener.bind(target);
    const remove = target.removeEventListener.bind(target);
    // Keyed by type, handler and capture, as the browser matches them.
    const attached = new Set<string>();
    const ids = new WeakMap<object, number>();
    let next = 0;
    const key = (type: string, fn: unknown, options: unknown) => {
      const capture =
        typeof options === 'boolean'
          ? options
          : !!(options as AddEventListenerOptions)?.capture;
      const obj = fn as object;
      if (!ids.has(obj)) ids.set(obj, ++next);
      return `${type}|${ids.get(obj)}|${capture}`;
    };
    vi.spyOn(target, 'addEventListener').mockImplementation(
      (type: string, fn: unknown, options?: unknown) => {
        const signal =
          typeof options === 'object' && options
            ? (options as AddEventListenerOptions).signal
            : undefined;
        if (signal)
          seen.listeners.push({
            what: `${name}:${type}`,
            live: () => !signal.aborted,
          });
        else {
          const k = key(type, fn, options);
          attached.add(k);
          seen.listeners.push({
            what: `${name}:${type}`,
            live: () => attached.has(k),
          });
        }
        add(type, fn as EventListener, options as AddEventListenerOptions);
      },
    );
    vi.spyOn(target, 'removeEventListener').mockImplementation(
      (type: string, fn: unknown, options?: unknown) => {
        attached.delete(key(type, fn, options));
        remove(type, fn as EventListener, options as EventListenerOptions);
      },
    );
  }

  const start = window.setInterval.bind(window);
  const stop = window.clearInterval.bind(window);
  vi.spyOn(window, 'setInterval').mockImplementation(((
    fn: TimerHandler,
    ms?: number,
  ) => {
    const id = start(fn, ms);
    seen.started++;
    seen.running.add(id);
    return id;
  }) as typeof window.setInterval);
  vi.spyOn(window, 'clearInterval').mockImplementation(((id?: number) => {
    seen.running.delete(id);
    stop(id);
  }) as typeof window.clearInterval);

  for (const name of [
    'ResizeObserver',
    'IntersectionObserver',
    'MutationObserver',
  ] as const) {
    const Real = window[name] as unknown as new (
      ...a: unknown[]
    ) => { disconnect(): void };
    vi.stubGlobal(
      name,
      class extends Real {
        constructor(...a: unknown[]) {
          super(...a);
          const rec = { what: name, live: true };
          seen.observers.push(rec);
          const disconnect = this.disconnect.bind(this);
          this.disconnect = () => {
            rec.live = false;
            disconnect();
          };
        }
      },
    );
  }
  return seen;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mountAndLeave() {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  );
  const seen = record();
  render(Dashboard, { view: 'issues' });
  await expect.poll(() => seen.listeners.length).toBeGreaterThan(0);
  cleanup();
  return seen;
}

test('leaving the page takes off every listener it put on the window and document', async () => {
  const seen = await mountAndLeave();
  expect(seen.listeners.filter((l) => l.live()).map((l) => l.what)).toEqual([]);
});

test('leaving the page stops every interval it started', async () => {
  const seen = await mountAndLeave();
  // The recorder must have seen the page start one, or an empty set proves nothing.
  expect(seen.started).toBeGreaterThan(0);
  expect([...seen.running]).toEqual([]);
});

test('leaving the page disconnects every observer it made', async () => {
  const seen = await mountAndLeave();
  expect(seen.observers.length).toBeGreaterThan(0);
  expect(seen.observers.filter((o) => o.live).map((o) => o.what)).toEqual([]);
});
