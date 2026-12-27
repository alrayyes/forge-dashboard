/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  type ClosedRow,
  readClosedIssues,
  readClosedPullRequests,
} from './closed-items';

// The reads behind the Backlog and time cards: what the compact closed lists
// answered, turned back into the rows the cards and filters read (#8702).

const reply = {
  windowDays: 90,
  filling: false,
  repos: [{ forge: 'github', repo: 'somebody/app' }],
  authors: [{ forge: 'github', login: 'pia', avatarUrl: 'https://a.test/p' }],
  labels: [
    { name: 'bug', color: 'd73a4a' },
    { name: 'docs', color: '0075ca' },
  ],
  items: {
    repo: [0],
    author: [0],
    labels: [[1, 0]],
    createdAt: [1_790_000_000],
    closedAt: [1_790_500_000],
    closeReason: ['completed'],
  },
};

const row: ClosedRow = {
  forge: 'github',
  repo: 'somebody/app',
  title: '',
  author: 'pia',
  authorAvatarUrl: 'https://a.test/p',
  labels: [reply.labels[1], reply.labels[0]],
  // Milliseconds, as the reply's own seconds: no date text to parse (#8710).
  createdAt: 1_790_000_000_000,
  closedAt: 1_790_500_000_000,
  updatedAt: 1_790_500_000_000,
  closeReason: 'completed',
};

const answering = (response: Response | Error) => {
  const calls: string[] = [];
  const doFetch = async (url: string) => {
    calls.push(url);
    if (response instanceof Error) throw response;
    return response;
  };
  return { doFetch, calls };
};

const tagged = (body: object, etag: string) =>
  Response.json(body, { headers: { ETag: etag } });

describe('readClosedIssues', () => {
  test('asks for the compact list without titles and hands back rows', async () => {
    const { doFetch, calls } = answering(tagged(reply, '"a"'));
    expect(await readClosedIssues(doFetch)).toEqual({
      kind: 'ready',
      etag: '"a"',
      titled: false,
      reply: { windowDays: 90, filling: false, items: [row] },
    });
    expect(calls).toEqual(['/api/v1/issues/closed/compact']);
  });

  test('asks for titles and numbers when wanted', async () => {
    const { doFetch, calls } = answering(
      tagged(
        {
          ...reply,
          items: { ...reply.items, number: [12], title: ['Fix it'] },
        },
        '"b"',
      ),
    );
    const read = await readClosedIssues(doFetch, { titles: true });
    expect(calls).toEqual(['/api/v1/issues/closed/compact?titles=true']);
    expect(read).toMatchObject({
      titled: true,
      reply: { items: [{ number: 12, title: 'Fix it' }] },
    });
  });

  test('a reply with the tag already held is not parsed again', async () => {
    const response = tagged(reply, '"a"');
    const { doFetch } = answering(response);
    expect(await readClosedIssues(doFetch, { held: '"a"' })).toEqual({
      kind: 'unchanged',
    });
    expect(response.bodyUsed).toBe(false);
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

describe('readClosedPullRequests', () => {
  test('asks for the compact list, with null for one not merged', async () => {
    const { closeReason: _, ...columns } = reply.items;
    const { doFetch, calls } = answering(
      tagged({ ...reply, items: { ...columns, mergedAt: [null] } }, '"c"'),
    );
    const read = await readClosedPullRequests(doFetch);
    expect(calls).toEqual(['/api/v1/pull-requests/closed/compact']);
    const { closeReason: __, ...pull } = row;
    expect(read).toMatchObject({
      reply: { items: [{ ...pull, mergedAt: null }] },
    });
  });

  test('a reply that is not the shape names pull requests', async () => {
    const { doFetch } = answering(Response.json({}));
    expect(await readClosedPullRequests(doFetch)).toEqual({
      kind: 'error',
      message: 'The reply was not closed pull requests',
    });
  });
});
