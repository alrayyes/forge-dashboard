import { describe, expect, test } from 'bun:test';
import { isChunkLoadError, reloadOnceForChunkError } from './chunk-reload';

describe('isChunkLoadError', () => {
  test.each([
    'Failed to fetch dynamically imported module: https://h.example/_app/a.js',
    'error loading dynamically imported module: https://h.example/_app/a.js',
    'Importing a module script failed.',
  ])('recognises %s', (message) => {
    expect(isChunkLoadError(new TypeError(message))).toBe(true);
  });

  test('recognises a bare message string', () => {
    expect(isChunkLoadError('Importing a module script failed.')).toBe(true);
  });

  test.each([
    new TypeError("Cannot read properties of null (reading 'length')"),
    new Error('Failed to fetch'),
    'boom',
    undefined,
    null,
    { message: 42 },
  ])('ignores %p', (error) => {
    expect(isChunkLoadError(error)).toBe(false);
  });
});

function harness(now = 1_000_000) {
  const store = new Map<string, string>();
  let reloads = 0;
  const deps = {
    storage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    now: () => now,
    reload: () => void reloads++,
  };
  return {
    deps,
    store,
    reloads: () => reloads,
    at: (t: number) => {
      now = t;
    },
  };
}

const stale = new TypeError('Failed to fetch dynamically imported module: x');

describe('reloadOnceForChunkError', () => {
  test('reloads the page for a chunk error', () => {
    const h = harness();
    expect(reloadOnceForChunkError(stale, h.deps)).toBe(true);
    expect(h.reloads()).toBe(1);
  });

  test('leaves any other error alone', () => {
    const h = harness();
    expect(reloadOnceForChunkError(new Error('boom'), h.deps)).toBe(false);
    expect(h.reloads()).toBe(0);
  });

  test('does not reload a second time within a minute', () => {
    const h = harness();
    reloadOnceForChunkError(stale, h.deps);
    h.at(1_000_000 + 59_000);
    expect(reloadOnceForChunkError(stale, h.deps)).toBe(false);
    expect(h.reloads()).toBe(1);
  });

  test('may reload again once the flag is 60 seconds old', () => {
    const h = harness();
    reloadOnceForChunkError(stale, h.deps);
    h.at(1_000_000 + 60_000);
    expect(reloadOnceForChunkError(stale, h.deps)).toBe(true);
    expect(h.reloads()).toBe(2);
  });

  test('sets the flag before it reloads', () => {
    const h = harness();
    let flagWhenReloading: string | undefined;
    h.deps.reload = () => {
      flagWhenReloading = [...h.store.values()][0];
    };
    reloadOnceForChunkError(stale, h.deps);
    expect(flagWhenReloading).toBe('1000000');
  });

  test('does not reload when storage cannot keep the flag', () => {
    const h = harness();
    h.deps.storage.setItem = () => {
      throw new Error('private mode');
    };
    expect(reloadOnceForChunkError(stale, h.deps)).toBe(false);
    expect(h.reloads()).toBe(0);
  });

  test('does not reload without storage', () => {
    const h = harness();
    expect(
      reloadOnceForChunkError(stale, { ...h.deps, storage: undefined }),
    ).toBe(false);
    expect(h.reloads()).toBe(0);
  });
});
