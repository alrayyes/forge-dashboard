/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readClosedIssues } from './closed-issues';

// The read behind the Time to close card: what `GET /api/v1/issues/closed`
// answered, in the three ways the card draws (#7420).

const reply = { windowDays: 90, filling: false, items: [] };

const answering = (response: Response | Error) => {
  const calls: string[] = [];
  const doFetch = async (url: string) => {
    calls.push(url);
    if (response instanceof Error) throw response;
    return response;
  };
  return { doFetch, calls };
};

describe('readClosedIssues', () => {
  test('asks for the closed issues and hands back the reply', async () => {
    const { doFetch, calls } = answering(Response.json(reply));
    expect(await readClosedIssues(doFetch)).toEqual({ kind: 'ready', reply });
    expect(calls).toEqual(['/api/v1/issues/closed']);
  });

  test('a 401 is signed out, so the page sends the person to sign in', async () => {
    const { doFetch } = answering(new Response('', { status: 401 }));
    expect(await readClosedIssues(doFetch)).toEqual({ kind: 'signed-out' });
  });

  test('another status is an error that names it', async () => {
    const { doFetch } = answering(new Response('', { status: 503 }));
    expect(await readClosedIssues(doFetch)).toEqual({
      kind: 'error',
      message: 'The server answered 503',
    });
  });

  test('a network failure is an error', async () => {
    const { doFetch } = answering(new Error('offline'));
    expect(await readClosedIssues(doFetch)).toEqual({
      kind: 'error',
      message: 'offline',
    });
  });

  test('a reply that is not the shape is an error, not a card of NaN', async () => {
    const { doFetch } = answering(Response.json({ items: 'nope' }));
    expect((await readClosedIssues(doFetch)).kind).toBe('error');
  });
});
