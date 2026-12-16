import { expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import Dashboard from './Dashboard.svelte';

// Leaving the page must leave nothing of it running (#6994, criterion 2): no
// window or document listener, no interval, and no observer. The
// page is mounted once with every browser hook recorded, then unmounted.

type Hooked = { aborted: () => boolean; what: string };

function record() {
  const listeners: Hooked[] = [];
  const intervals = new Set<unknown>();
  const observers: { what: string; live: boolean }[] = [];

  for (const target of [window, document] as (Window | Document)[]) {
    const add = target.addEventListener.bind(target);
    const remove = target.removeEventListener.bind(target);
    const live = new Map<string, number>();
    vi.spyOn(target, 'addEventListener').mockImplementation(
      (type: string, listener: unknown, options?: unknown) => {
        const signal =
          typeof options === 'object' && options
            ? (options as AddEventListenerOptions).signal
            : undefined;
        const key = `${target === window ? 'window' : 'document'}:${type}`;
        if (signal)
          listeners.push({ what: key, aborted: () => signal.aborted });
        else {
          live.set(key, (live.get(key) ?? 0) + 1);
          listeners.push({
            what: key,
            aborted: () => (live.get(key) ?? 0) === 0,
          });
        }
        add(
          type,
          listener as EventListener,
          options as AddEventListenerOptions,
        );
      },
    );
    vi.spyOn(target, 'removeEventListener').mockImplementation(
      (type: string, listener: unknown, options?: unknown) => {
        const key = `${target === window ? 'window' : 'document'}:${type}`;
        live.set(key, Math.max(0, (live.get(key) ?? 0) - 1));
        remove(
          type,
          listener as EventListener,
          options as EventListenerOptions,
        );
      },
    );
  }

  const setI = window.setInterval.bind(window);
  const clearI = window.clearInterval.bind(window);
  vi.spyOn(window, 'setInterval').mockImplementation(((
    fn: TimerHandler,
    ms?: number,
  ) => {
    const id = setI(fn, ms);
    intervals.add(id);
    return id;
  }) as typeof window.setInterval);
  vi.spyOn(window, 'clearInterval').mockImplementation(((id?: number) => {
    intervals.delete(id);
    clearI(id);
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
          observers.push(rec);
          const disconnect = this.disconnect.bind(this);
          this.disconnect = () => {
            rec.live = false;
            disconnect();
          };
        }
      },
    );
  }

  return { listeners, intervals, observers };
}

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
  expect(seen.listeners.filter((l) => !l.aborted()).map((l) => l.what)).toEqual(
    [],
  );
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('leaving the page stops every interval it started', async () => {
  const seen = await mountAndLeave();
  expect([...seen.intervals]).toEqual([]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('leaving the page disconnects every observer it made', async () => {
  const seen = await mountAndLeave();
  expect(seen.observers.filter((o) => o.live).map((o) => o.what)).toEqual([]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
