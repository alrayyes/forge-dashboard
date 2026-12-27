import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import { type MockRoute, mockFetch } from '../../.storybook/mock-fetch.js';

const realWindow = globalThis.window;
const original = mock(async () => new Response('from the network'));
let restore = () => {};

beforeEach(() => {
  globalThis.window = {
    fetch: original,
    location: { href: 'http://app.test/page' },
  } as unknown as typeof window;
  original.mockClear();
});

afterEach(() => {
  restore();
  globalThis.window = realWindow;
});

function send(
  routes: MockRoute[],
  input: RequestInfo | URL = '/api/x',
  init?: RequestInit,
) {
  restore = mockFetch(routes);
  return window.fetch(input, init);
}

describe('mockFetch', () => {
  test.each([
    ['a path', '/api/x?q=1'],
    ['a URL', new URL('http://app.test/api/x?q=1')],
    ['a Request', new Request('http://app.test/api/x?q=1')],
  ])('matches %s on its path and query', async (_, input) => {
    const res = await send(
      [{ match: /^\/api\/x\?q=1$/, body: { ok: true } }],
      input,
    );
    expect(await res.json()).toEqual({ ok: true });
  });

  test('passes an unmatched request on', async () => {
    const res = await send([{ match: /other/ }]);
    expect(await res.text()).toBe('from the network');
    expect(original).toHaveBeenCalledTimes(1);
  });

  test('answers 200 with an empty object, plus the headers given', async () => {
    const res = await send([{ match: /x/, headers: { 'Retry-After': '3' } }]);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('application/json');
    expect(res.headers.get('Retry-After')).toBe('3');
    expect(await res.json()).toEqual({});
  });

  test('answers a 204 without a body', async () => {
    const res = await send([{ match: /x/, status: 204, body: { no: 1 } }]);
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
  });

  test('hands onCall the body, or nothing when it is not text', async () => {
    const onCall = mock((_: string) => {});
    await send([{ match: /x/, onCall }], '/api/x', {
      method: 'PUT',
      body: 'sent',
    });
    await window.fetch('/api/x');
    expect(onCall.mock.calls).toEqual([['sent'], ['']]);
  });

  test('never answers a hanging route, nor reports the call', async () => {
    const onCall = mock((_: string) => {});
    const answered = send([{ match: /x/, hang: true, onCall }]);
    const first = await Promise.race([answered, Bun.sleep(5).then(() => 'no')]);
    expect(first).toBe('no');
    expect(onCall).not.toHaveBeenCalled();
  });

  test.each([201, 204])(
    'answers a %i only once `until` settles',
    async (status) => {
      const gate = Promise.withResolvers<void>();
      let done = false;
      const answered = send([{ match: /x/, status, until: gate.promise }]);
      void answered.then(() => {
        done = true;
      });
      await Bun.sleep(5);
      expect(done).toBe(false);
      gate.resolve();
      expect((await answered).status).toBe(status);
    },
  );

  test('answers after the delay', async () => {
    const started = performance.now();
    await send([{ match: /x/, delayMs: 20 }]);
    expect(performance.now() - started).toBeGreaterThanOrEqual(15);
  });

  test('puts the real fetch back', () => {
    mockFetch([])();
    expect(window.fetch).toBe(original as unknown as typeof fetch);
  });
});
