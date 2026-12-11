import { describe, expect, test } from 'bun:test';
import { createMilestonePager } from './milestone-pager.js';

type Partial = Record<string, true>;
type Page = { items: number[]; next?: string; open?: number; closed?: number };

function replyOf(
  repo: string,
  number: number,
  forge: string,
  from: {
    pages: Record<string, Page[]>;
    state: string;
    at: number;
    board: boolean;
  },
) {
  const list = from.pages[`${repo}:${from.state}`] ?? [];
  const closed = from.pages[`${repo}:closed`]?.[0]?.closed ?? 0;
  return {
    repo,
    milestone: {
      number,
      title: 'v2',
      state: 'open',
      dueOn: null,
      url: `https://forge/${forge}`,
    },
    openCount: from.pages[`${repo}:open`]?.[0]?.open ?? 0,
    closedCount: from.board ? null : closed,
    complete: !from.board,
    readAt: '2026-12-10T10:00:00Z',
    items: (list[from.at] ?? { items: [] }).items.map((n) => ({
      number: n,
      repo,
      state: from.state,
    })),
    pullRequests: {},
    nextCursor: !from.board && list[from.at + 1] ? String(from.at + 1) : null,
    moreUrl: `https://forge/${forge}`,
  };
}

// A fake server: pages of issues per repository and state, keyed by cursor.
function server(
  pages: Record<string, Page[]>,
  calls: string[] = [],
  partial: Partial = {},
) {
  const doFetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x');
    const [, , , , forge, owner, repo, number] = url.pathname.split('/');
    const state = url.searchParams.get('state') ?? 'open';
    const cursor = url.searchParams.get('cursor');
    calls.push(
      `${repo}:${state}:${cursor ?? '-'}:${url.searchParams.get('limit') ?? '-'}${url.searchParams.get('cached') ? ':cached' : ''}`,
    );
    const at = cursor ? Number(cursor) : 0;
    // What a cached read with nothing kept answers: the open issues alone.
    const board =
      Boolean(partial[`${owner}/${repo}`]) && url.searchParams.has('cached');
    if (board && state === 'closed') return new Response('{}', { status: 404 });
    const body = replyOf(`${owner}/${repo}`, Number(number), forge, {
      pages,
      state,
      at,
      board,
    });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return doFetch;
}

const api = { forge: 'github', repo: 'o/api', number: 1 };
const web = { forge: 'github', repo: 'o/web', number: 2 };

describe('createMilestonePager', () => {
  test('a partial answer stops the read: no closed call, no closed count', async () => {
    const calls: string[] = [];
    const pager = createMilestonePager(
      server({ 'o/api:open': [{ items: [1, 2], open: 2 }] }, calls, {
        'o/api': true,
      }),
      [api],
      { first: 5, more: 5 },
    );
    const result = await pager.first({ cached: true });
    expect(calls).toEqual(['api:open:-:5:cached']);
    if (result.kind !== 'ready') throw new Error(result.kind);
    expect(result.view.complete).toBe(false);
    expect(result.view.closedCount).toBeNull();
    expect(result.view.items).toHaveLength(2);
    expect(result.view.hasMore).toBe(false);
  });
  test('a live read after a partial one is complete and replaces it', async () => {
    const pager = createMilestonePager(
      server(
        {
          'o/api:open': [{ items: [1, 2], open: 2 }],
          'o/api:closed': [{ items: [9], closed: 1 }],
        },
        [],
        { 'o/api': true },
      ),
      [api],
      { first: 5, more: 5 },
    );
    await pager.first({ cached: true });
    const live = await pager.first();
    if (live.kind !== 'ready') throw new Error(live.kind);
    expect(live.view.complete).toBe(true);
    expect(live.view.closedCount).toBe(1);
    expect(live.view.items.map((i) => i.number)).toEqual([1, 2, 9]);
  });
  test('pages the open group, then the closed group', async () => {
    const calls: string[] = [];
    const pager = createMilestonePager(
      server(
        {
          'o/api:open': [{ items: [1, 2], open: 3 }, { items: [3] }],
          'o/api:closed': [{ items: [9], closed: 1 }],
        },
        calls,
      ),
      [api],
      { first: 2, more: 2 },
    );
    const first = await pager.first();
    expect(first.kind).toBe('ready');
    if (first.kind !== 'ready') return;
    expect(first.view.items.map((i) => i.number)).toEqual([1, 2]);
    expect(first.view.hasMore).toBe(true);
    const next = await pager.more();
    if (next.kind !== 'ready') throw new Error('not ready');
    expect(next.view.items.map((i) => i.number)).toEqual([1, 2, 3, 9]);
    expect(next.view.hasMore).toBe(false);
    expect(calls).toEqual(['api:open:-:2', 'api:open:1:2', 'api:closed:-:1']);
  });

  test('the first read fills its page from the closed group when the open one is short', async () => {
    const pager = createMilestonePager(
      server({
        'o/api:open': [{ items: [1], open: 1 }],
        'o/api:closed': [{ items: [8, 9], closed: 2 }],
      }),
      [api],
      { first: 3, more: 3 },
    );
    const first = await pager.first();
    if (first.kind !== 'ready') throw new Error('not ready');
    expect(first.view.items.map((i) => i.number)).toEqual([1, 8, 9]);
    expect(first.view.hasMore).toBe(false);
  });

  test('one call per repository, merged, counts summed', async () => {
    const calls: string[] = [];
    const pager = createMilestonePager(
      server(
        {
          'o/api:open': [{ items: [1], open: 1 }],
          'o/web:open': [{ items: [5], open: 4 }],
        },
        calls,
      ),
      [api, web],
      { first: 5, more: 5 },
    );
    const first = await pager.first();
    if (first.kind !== 'ready') throw new Error('not ready');
    expect(first.view.items.map((i) => i.number)).toEqual([1, 5]);
    expect(first.view.openCount).toBe(5);
    expect(first.view.repos).toEqual(['o/api', 'o/web']);
  });

  test('a cached first read asks for what the server kept', async () => {
    const calls: string[] = [];
    const pager = createMilestonePager(
      server({ 'o/api:open': [{ items: [1], open: 1 }] }, calls),
      [api],
      { first: 5, more: 5 },
    );
    await pager.first({ cached: true });
    expect(calls[0]).toBe('api:open:-:5:cached');
  });

  test('a failed read is an error and the pager can try again', async () => {
    let fail = true;
    const ok = server({ 'o/api:open': [{ items: [1], open: 1 }] });
    const pager = createMilestonePager(
      (async (...args: Parameters<typeof fetch>) =>
        fail ? new Response('', { status: 502 }) : ok(...args)) as typeof fetch,
      [api],
      { first: 5, more: 5 },
    );
    expect((await pager.first()).kind).toBe('error');
    fail = false;
    expect((await pager.first()).kind).toBe('ready');
  });

  test('a failed more() keeps nothing half-read, and a retry reads the page once', async () => {
    let failClosed = true;
    const calls: string[] = [];
    const ok = server(
      {
        'o/api:open': [{ items: [1, 2], open: 3 }, { items: [3] }],
        'o/api:closed': [{ items: [9], closed: 1 }],
      },
      calls,
    );
    const pager = createMilestonePager(
      (async (...args: Parameters<typeof fetch>) =>
        failClosed && String(args[0]).includes('state=closed')
          ? new Response('', { status: 502 })
          : ok(...args)) as typeof fetch,
      [api],
      { first: 2, more: 2 },
    );
    const first = await pager.first();
    if (first.kind !== 'ready') throw new Error('not ready');

    // The Open page arrives, then the Closed one fails. The rollback must
    // rewind the Open cursor too, so each retry reads that page again (the
    // fetch calls below pin it). Without it the retry would skip the Open
    // page. (`latest` is not checked: a retry reads the same repositories
    // again and replaces it, so no public call can tell it was restored.)
    const failed = await pager.more();
    expect(failed.kind).toBe('error');

    const again = await pager.more();
    expect(again.kind).toBe('error');
    failClosed = false;
    const retry = await pager.more();
    if (retry.kind !== 'ready') throw new Error('not ready');
    expect(retry.view.items.map((i) => i.number)).toEqual([1, 2, 3, 9]);
    expect(retry.view.openCount).toBe(3);
    expect(retry.view.closedCount).toBe(1);
    expect(retry.view.hasMore).toBe(false);
    // The Open page for cursor 1 was read by each of the three more() calls.
    expect(calls.filter((c) => c === 'api:open:1:2')).toHaveLength(3);
  });
});
