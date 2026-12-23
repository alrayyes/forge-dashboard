/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { whenReady } from './browser-deps';

describe('whenReady', () => {
  test('gives what the worker is ready with, and leaves no timer running', async () => {
    const cleared: unknown[] = [];
    const real = globalThis.clearTimeout;
    globalThis.clearTimeout = ((id: never) => {
      cleared.push(id);
      real(id);
    }) as typeof clearTimeout;
    try {
      expect(await whenReady(Promise.resolve('reg'), 60_000)).toBe('reg');
    } finally {
      globalThis.clearTimeout = real;
    }
    expect(cleared).toHaveLength(1);
  });

  test('a worker that never starts fails with a TimeoutError', async () => {
    const err = await whenReady(new Promise<never>(() => {}), 5).catch(
      (e: unknown) => e,
    );
    expect((err as Error).name).toBe('TimeoutError');
  });

  test('a ready that rejects passes its own error through', async () => {
    const err = await whenReady(
      Promise.reject(new Error('boom')),
      60_000,
    ).catch((e: unknown) => e);
    expect((err as Error).message).toBe('boom');
  });
});
