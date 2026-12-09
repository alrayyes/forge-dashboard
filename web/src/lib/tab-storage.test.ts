import { afterEach, describe, expect, test } from 'bun:test';
import { tabStorage } from './tab-storage';

const realWindow = (globalThis as { window?: unknown }).window;
afterEach(() => {
  (globalThis as { window?: unknown }).window = realWindow;
});

describe('the tab storage', () => {
  test('is the window sessionStorage', () => {
    const sessionStorage = {} as Storage;
    (globalThis as { window?: unknown }).window = { sessionStorage };
    expect(tabStorage()).toBe(sessionStorage);
  });

  test('is undefined when the browser blocks it', () => {
    (globalThis as { window?: unknown }).window = {
      get sessionStorage(): Storage {
        throw new Error('blocked');
      },
    };
    expect(tabStorage()).toBeUndefined();
  });

  test('is undefined where there is no window', () => {
    (globalThis as { window?: unknown }).window = undefined;
    expect(tabStorage()).toBeUndefined();
  });
});
