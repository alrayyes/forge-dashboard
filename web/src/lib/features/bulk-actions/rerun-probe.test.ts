/// <reference types="bun" />
import { afterEach, describe, expect, test } from 'bun:test';
import { probeRerunnable } from './rerun-probe';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const answering = (status: number) => {
  globalThis.fetch = (async () =>
    new Response('{}', { status })) as unknown as typeof fetch;
  return probeRerunnable({ forge: 'github', repo: 'o/r', number: 1 });
};

describe('probeRerunnable', () => {
  test('a rate limit is said apart from a check that could not look', async () => {
    expect(await answering(429)).toEqual({ rateLimited: true });
    expect(await answering(502)).toEqual({ unknown: true });
  });
});
