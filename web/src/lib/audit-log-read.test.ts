/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { mergeEvents, readAuditPage } from './audit-log-read';

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));
const q = new URLSearchParams({ type: 'forge_call' });

describe('readAuditPage', () => {
  test('asks for the server events with the query', async () => {
    let asked = '';
    await readAuditPage(q, (url) => {
      asked = url;
      return json({ events: [], cut: false });
    });
    expect(asked).toBe('/api/v1/server-events?type=forge_call');
  });

  test('a page comes back ready, with its cut flag and nextBefore', async () => {
    const r = await readAuditPage(q, () =>
      json({ events: [], cut: true, nextBefore: 'b1' }),
    );
    expect(r).toEqual({
      kind: 'ready',
      page: { events: [], cut: true, nextBefore: 'b1' },
    });
  });

  test('a 401 says signed out', async () => {
    expect((await readAuditPage(q, () => json({}, 401))).kind).toBe(
      'signed-out',
    );
  });

  test('a failure carries the server message', async () => {
    const r = await readAuditPage(q, () => json({ error: 'nope' }, 500));
    expect(r).toEqual({ kind: 'error', message: 'nope' });
  });

  test('a failure with no body names the status', async () => {
    const r = await readAuditPage(q, () =>
      Promise.resolve(new Response('', { status: 502 })),
    );
    expect(r).toEqual({
      kind: 'error',
      message: 'The audit log could not be read (502).',
    });
  });

  test('a network error is an error, not a throw', async () => {
    const r = await readAuditPage(q, () =>
      Promise.reject(new Error('offline')),
    );
    expect(r).toEqual({ kind: 'error', message: 'offline' });
  });
});

describe('mergeEvents', () => {
  const e = (id: number) => ({ id, at: '2026-12-15T10:00:00Z' });

  test('adds an older page to the ones already shown', () => {
    expect(mergeEvents([e(3), e(4)], [e(1), e(2)]).map((x) => x.id)).toEqual([
      1, 2, 3, 4,
    ]);
  });

  test('an event seen twice stays once', () => {
    expect(mergeEvents([e(2), e(3)], [e(1), e(2)]).map((x) => x.id)).toEqual([
      1, 2, 3,
    ]);
  });
});
