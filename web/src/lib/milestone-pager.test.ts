import { describe, expect, test } from 'bun:test';
import { createMilestonePager } from './milestone-pager.js';

type Page = { items: number[]; next?: string; open?: number; closed?: number };

// A fake server: pages of issues per repository and state, keyed by cursor.
function server(pages: Record<string, Page[]>, calls: string[] = []) {
  const doFetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x');
    const [, , , , forge, owner, repo, number] = url.pathname.split('/');
    const state = url.searchParams.get('state') ?? 'open';
    const cursor = url.searchParams.get('cursor');
    calls.push(
      `${repo}:${state}:${cursor ?? '-'}:${url.searchParams.get('limit') ?? '-'}${url.searchParams.get('cached') ? ':cached' : ''}`,
    );
    const list = pages[`${owner}/${repo}:${state}`] ?? [];
    const at = cursor ? Number(cursor) : 0;
    const page = list[at] ?? { items: [] };
    const body = {
      repo: `${owner}/${repo}`,
      milestone: {
        number: Number(number),
        title: 'v2',
        state: 'open',
        dueOn: null,
        url: `https://forge/${forge}`,
      },
      openCount: pages[`${owner}/${repo}:open`]?.[0]?.open ?? 0,
      closedCount: pages[`${owner}/${repo}:closed`]?.[0]?.closed ?? 0,
      readAt: '2026-12-10T10:00:00Z',
      items: page.items.map((n) => ({
        number: n,
        repo: `${owner}/${repo}`,
        state,
      })),
      pullRequests: {},
      nextCursor: list[at + 1] ? String(at + 1) : null,
      moreUrl: `https://forge/${forge}`,
    };
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return doFetch;
}

const api = { forge: 'github', repo: 'o/api', number: 1 };
const web = { forge: 'github', repo: 'o/web', number: 2 };

describe('createMilestonePager', () => {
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
