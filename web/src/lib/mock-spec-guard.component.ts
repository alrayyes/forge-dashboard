// The component tests' mocks are held to api/openapi.yaml, as the specs' are
// (web/mock-spec-guard.ts). Each test here mocks an answer and takes the
// problems itself, or the guard would fail it.
import { afterEach, describe, expect, test, vi } from 'vitest';
import { takeProblems } from '../../mock-spec-guard';

const realFetch = window.fetch;

const mock = (answer: () => Promise<unknown>) =>
  answer as unknown as typeof fetch;

// GET /api/version documents a JSON body with a `version`.
const wrong = mock(async () => Response.json({ version: 7 }));
const key = 'GET /api/version 200 schema /version type';

async function keys(): Promise<string[]> {
  await fetch('/api/version');
  return (await takeProblems()).map((p) => p.key);
}

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a mock that disagrees with the spec is caught', () => {
  test('assigned to window.fetch', async () => {
    window.fetch = wrong;
    expect(await keys()).toContain(key);
  });

  test('stubbed with vi.stubGlobal', async () => {
    const stub = vi.fn(wrong);
    vi.stubGlobal('fetch', stub);
    expect(await keys()).toContain(key);
    expect(stub).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith('/api/version');
  });

  test('spied with vi.spyOn', async () => {
    const spy = vi.spyOn(window, 'fetch').mockImplementation(wrong);
    expect(await keys()).toContain(key);
    expect(spy).toHaveBeenCalledOnce();
  });

  test('answered by a stand-in that is no Response', async () => {
    window.fetch = mock(async () => ({
      ok: true,
      json: async () => ({ version: 7 }),
    }));
    expect(await keys()).toContain(key);
  });
});

describe('a 404', () => {
  // A test's catch-all answers 404 for whatever it didn't mock. Which test a
  // background read lands in depends on timing, so a baseline couldn't list
  // those and come out the same on every run.
  test.each([null, '{}', 'not found', '{"error":"not stubbed"}'])(
    'with the body %s, where the spec has none, is not judged',
    async (body) => {
      window.fetch = mock(async () => new Response(body, { status: 404 }));
      await fetch('/api/version');
      expect(await takeProblems()).toEqual([]);
    },
  );

  test('the spec documents is held to its schema', async () => {
    window.fetch = mock(async () =>
      Response.json({ message: 'gone' }, { status: 404 }),
    );
    await fetch('/api/v1/releases/details');
    expect((await takeProblems()).map((p) => p.key)).toContain(
      'GET /api/v1/releases/details 404 schema /error required',
    );
  });
});

describe('the answer the page gets', () => {
  test('is checked when the page never reads it', async () => {
    window.fetch = wrong;
    await fetch('/api/version');
    expect((await takeProblems()).map((p) => p.key)).toContain(key);
  });

  test('is checked as the page read it', async () => {
    window.fetch = wrong;
    const res = await fetch('/api/version');
    const read = await res.json();
    read.version = 'changed by the page';
    expect((await takeProblems()).map((p) => p.key)).toContain(key);
  });

  test('can have its body cancelled', async () => {
    window.fetch = wrong;
    const res = await fetch('/api/version');
    await res.body?.cancel();
    expect(await takeProblems()).toEqual([]);
  });
});

describe('what is left alone', () => {
  test('a mock that matches', async () => {
    window.fetch = mock(async () =>
      Response.json({ version: '1.0.0', apiVersion: 'v1' }),
    );
    const res = await fetch('/api/version');
    expect((await res.json()).version).toBe('1.0.0');
    expect(await takeProblems()).toEqual([]);
  });

  test('the real fetch, put back after a mock or a stub', async () => {
    window.fetch = wrong;
    window.fetch = realFetch;
    expect(window.fetch).toBe(realFetch);
    vi.stubGlobal('fetch', wrong);
    vi.unstubAllGlobals();
    expect(window.fetch).toBe(realFetch);
  });
});
