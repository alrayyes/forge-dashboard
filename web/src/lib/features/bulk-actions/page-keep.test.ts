import { afterEach, describe, expect, test } from 'bun:test';
import { createPageKeep } from './page-keep.js';

// Saving a page's keep-up-to-date setting (#8611).

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function setup(status: number | 'offline', body: unknown = null) {
  const sent: { url: string; method?: string; body?: unknown }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent.push({
      url,
      method: init?.method,
      body: JSON.parse(String(init?.body)),
    });
    if (status === 'offline') throw new TypeError('offline');
    return new Response(body === null ? null : JSON.stringify(body), {
      status,
    });
  }) as typeof fetch;
  let snapshot: Record<string, unknown> = { generatedAt: 'now' };
  let reads = 0;
  const dashboard = {
    pageAutoUpdate: undefined as
      | { pullRequests: boolean; bots: boolean }
      | undefined,
    pulls: [1, 2, 3],
  };
  const keep = createPageKeep({
    dashboard,
    feed: () => ({
      amend: (change) => {
        snapshot = change(snapshot as never) as never;
      },
      refreshQuietly: async () => {
        reads++;
      },
    }),
  });
  return {
    keep,
    sent,
    dashboard,
    snapshot: () => snapshot,
    reads: () => reads,
  };
}

describe('keeping a page up to date', () => {
  test('reads the page the button belongs to', () => {
    const t = setup(204);
    t.dashboard.pageAutoUpdate = { pullRequests: false, bots: true };

    expect(t.keep.on('update')).toBe(false);
    expect(t.keep.on('rebase')).toBe(true);
    expect(t.keep.listed()).toBe(3);
  });

  test.each([
    ['update', 'pullRequests'],
    ['rebase', 'bots'],
  ] as const)(
    'saves %s as the %s page and draws what was taken',
    async (kind, page) => {
      const t = setup(204);

      expect(await t.keep.save(kind, true)).toBe(true);
      expect(t.sent).toEqual([
        {
          url: '/api/v1/pull-requests/auto-update/pages',
          method: 'PUT',
          body: { page, enabled: true },
        },
      ]);
      expect(t.snapshot().pageAutoUpdate).toEqual({
        pullRequests: false,
        bots: false,
        [page]: true,
      });
      expect(t.reads()).toBe(1);
    },
  );

  test('turning the Bots page on hands back what it found (#9370)', async () => {
    const outcome = { asked: 1, waiting: 2, failed: 0 };
    const t = setup(200, outcome);

    expect(await t.keep.save('rebase', true)).toEqual(outcome);
    expect(t.reads()).toBe(1);
  });

  test.each([400, 500, 'offline'] as const)(
    'a save answered %s changes nothing',
    async (status) => {
      const t = setup(status);

      expect(await t.keep.save('update', true)).toBe(false);
      expect(t.snapshot().pageAutoUpdate).toBeUndefined();
      expect(t.reads()).toBe(0);
    },
  );
});
