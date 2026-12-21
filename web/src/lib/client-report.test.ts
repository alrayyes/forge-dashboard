import { describe, expect, test } from 'bun:test';
import { createClientReporter } from './client-report';
import type { Schema } from './data/api';

type Body = Schema<'ClientErrorReport'>;

function harness(over: { requestId?: string; stored?: string } = {}) {
  const sent: Body[] = [];
  const store = new Map<string, string>();
  if (over.stored) store.set('fd.clientReports', over.stored);
  let failSend = false;
  const report = createClientReporter({
    post: (body) => {
      if (failSend) throw new Error('offline');
      sent.push(body);
    },
    route: () => '/pull-requests',
    version: () => '23.1.0',
    requestId: () => over.requestId,
    storage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
    },
  });
  return { report, sent, fail: () => (failSend = true) };
}

function thrown(message: string, frame: string): Error {
  const error = new TypeError(message);
  error.stack = `TypeError: ${message}\n    at ${frame}`;
  return error;
}

describe('the report', () => {
  test('carries the message, first frame, route, version and request id', () => {
    const { report, sent } = harness({ requestId: 'req-9' });
    report(thrown('x is undefined', 'draw (https://h.example/_app/a.js:1:2)'));
    expect(sent).toEqual([
      {
        message: 'TypeError: x is undefined',
        frame: 'draw (/_app/a.js:1:2)',
        route: '/pull-requests',
        appVersion: '23.1.0',
        requestId: 'req-9',
      },
    ]);
  });

  test('leaves out what it does not have', () => {
    const { report, sent } = harness();
    report('plain string');
    expect(sent[0]).toEqual({
      message: 'plain string',
      route: '/pull-requests',
      appVersion: '23.1.0',
    });
  });

  test('scrubs a secret out of the message and the route', () => {
    const { report, sent } = harness();
    const secret = 'not-a-real-value';
    report(
      new Error(`failed password=${secret} for me@example.com`),
      '/a/me@example.com',
    );
    expect(sent[0]?.message).not.toContain(secret);
    expect(sent[0]?.message).not.toContain('me@example.com');
    expect(sent[0]?.route).not.toContain('me@example.com');
  });

  test('a route given by the caller replaces the default', () => {
    const { report, sent } = harness();
    report(new Error('x'), '/(app)/releases');
    expect(sent[0]?.route).toBe('/(app)/releases');
  });
});

describe('what it holds back', () => {
  test('the same exception is sent once', () => {
    const { report, sent } = harness();
    const again = () => thrown('boom', 'f (https://h.example/a.js:1:1)');
    report(again());
    report(again());
    expect(sent).toHaveLength(1);
  });

  test('a different exception is sent', () => {
    const { report, sent } = harness();
    report(thrown('one', 'f (https://h.example/a.js:1:1)'));
    report(thrown('two', 'f (https://h.example/a.js:1:1)'));
    expect(sent).toHaveLength(2);
  });

  test('a session sends at most five', () => {
    const { report, sent } = harness();
    for (let i = 0; i < 9; i++) report(new Error(`e${i}`));
    expect(sent).toHaveLength(5);
  });

  test('the count survives a reload within the session', () => {
    const { report, sent } = harness({ stored: '5' });
    report(new Error('after a reload'));
    expect(sent).toHaveLength(0);
  });

  test('a garbled stored count is a fresh start', () => {
    const { report, sent } = harness({ stored: 'many' });
    report(new Error('x'));
    expect(sent).toHaveLength(1);
  });
});

describe('best effort', () => {
  test('a send that throws is swallowed', () => {
    const { report, fail } = harness();
    fail();
    expect(() => report(new Error('x'))).not.toThrow();
  });

  test('a send that rejects is swallowed', async () => {
    const report = createClientReporter({
      post: () => Promise.reject(new Error('offline')),
      route: () => '/',
      version: () => undefined,
      requestId: () => undefined,
    });
    expect(() => report(new Error('x'))).not.toThrow();
    await Promise.resolve();
  });

  test('storage that throws does not stop the report', () => {
    const sent: Body[] = [];
    const report = createClientReporter({
      post: (b) => void sent.push(b),
      route: () => '/',
      version: () => undefined,
      requestId: () => undefined,
      storage: {
        getItem: () => {
          throw new Error('denied');
        },
        setItem: () => {
          throw new Error('denied');
        },
      },
    });
    report(new Error('x'));
    expect(sent).toHaveLength(1);
  });
});
