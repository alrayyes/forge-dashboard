import { beforeEach, expect, test, vi } from 'bun:test';
import { handleError } from './hooks.client';
import { lastClientError, resetClientError } from './lib/data/client-error';

beforeEach(resetClientError);

test('an unexpected error shows the generic text and is kept for the Copy', () => {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const error = new RangeError('too deep');
  error.stack =
    'RangeError: too deep\n    at f (https://h.example/_app/a.js:1:2)';
  const shown = handleError({ error, status: 500 } as never);
  spy.mockRestore();
  expect(shown).toEqual({ message: 'Something went wrong on our side' });
  expect(lastClientError()).toEqual({
    status: 500,
    message: 'RangeError: too deep',
    frame: 'f (/_app/a.js:1:2)',
  });
});

test('an unexpected error is reported to the server with its route', async () => {
  const sent: unknown[] = [];
  const realFetch = globalThis.fetch;
  const hadWindow = 'window' in globalThis;
  const realWindow = (globalThis as { window?: unknown }).window;
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  // The report is for a browser: give bun one, and a fetch to watch.
  Object.assign(globalThis, { window: globalThis });
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  }) as never;
  try {
    handleError({
      error: new RangeError('report me'),
      status: 500,
      event: { route: { id: '/(app)/releases' } },
    } as never);
    handleError({ error: new Error('not found'), status: 404 } as never);
  } finally {
    globalThis.fetch = realFetch;
    if (hadWindow) Object.assign(globalThis, { window: realWindow });
    else Reflect.deleteProperty(globalThis, 'window');
    spy.mockRestore();
  }
  expect(sent).toEqual([
    expect.objectContaining({
      message: 'RangeError: report me',
      route: '/(app)/releases',
    }),
  ]);
});

test('a failed chunk load reloads once, then shows the error page (#8174)', () => {
  const store = new Map<string, string>();
  let reloads = 0;
  const saved = ['window', 'sessionStorage', 'location'].map(
    (k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const,
  );
  Object.assign(globalThis, {
    window: globalThis,
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    location: { reload: () => void reloads++ },
  });
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const stale = new TypeError(
      'Failed to fetch dynamically imported module: x',
    );
    handleError({ error: stale, status: 500 } as never);
    expect(reloads).toBe(1);
    expect(lastClientError()).toBeUndefined();
    handleError({ error: stale, status: 500 } as never);
    expect(reloads).toBe(1);
    expect(lastClientError()?.message).toContain('dynamically imported');
  } finally {
    spy.mockRestore();
    for (const [k, d] of saved) {
      if (d) Object.defineProperty(globalThis, k, d);
      else Reflect.deleteProperty(globalThis, k);
    }
  }
});
