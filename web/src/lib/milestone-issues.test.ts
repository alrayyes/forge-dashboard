import { describe, expect, test } from 'bun:test';
import {
  dueFacts,
  type MilestoneIssuesReply,
  mergeReplies,
  milestoneUrl,
  readMilestonePage,
  readText,
  summaryOf,
} from './milestone-issues.js';

const target = { forge: 'github', repo: 'alrayyes/api', number: 4 };

function reply(
  over: Partial<MilestoneIssuesReply> & { ids?: number[] } = {},
): MilestoneIssuesReply {
  const { ids = [1], ...rest } = over;
  return {
    repo: 'alrayyes/api',
    milestone: {
      number: 4,
      title: 'v2',
      state: 'open',
      dueOn: null,
      url: 'https://example.test/m/4',
    },
    openCount: 3,
    closedCount: 2,
    complete: true,
    readAt: '2026-12-10T10:00:00Z',
    items: ids.map((n) => ({ number: n, repo: 'alrayyes/api' })),
    pullRequests: {},
    nextCursor: null,
    moreUrl: 'https://example.test/m/4',
    ...rest,
  } as unknown as MilestoneIssuesReply;
}

describe('milestoneUrl', () => {
  test('names the repository, state and cursor', () => {
    expect(milestoneUrl(target, { state: 'open' })).toBe(
      '/api/v1/milestones/github/alrayyes/api/4/issues?state=open',
    );
    expect(
      milestoneUrl(target, { state: 'closed', cursor: 'a b', cached: true }),
    ).toBe(
      '/api/v1/milestones/github/alrayyes/api/4/issues?state=closed&cursor=a%20b&cached=true',
    );
  });
});

describe('readMilestonePage', () => {
  const answer = (status: number, body: unknown = {}) =>
    (async () =>
      new Response(JSON.stringify(body), {
        status,
      })) as unknown as typeof fetch;

  test('a 200 is ready', async () => {
    const read = await readMilestonePage(answer(200, reply()), target, {
      state: 'open',
    });
    expect(read.kind).toBe('ready');
  });
  test('a 401 is signed out, a 404 is missing', async () => {
    expect(
      (await readMilestonePage(answer(401), target, { state: 'open' })).kind,
    ).toBe('signed-out');
    expect(
      (await readMilestonePage(answer(404), target, { state: 'open' })).kind,
    ).toBe('missing');
  });
  test('any other status, and a network failure, is an error', async () => {
    expect(
      (await readMilestonePage(answer(502), target, { state: 'open' })).kind,
    ).toBe('error');
    const down = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    expect(
      (await readMilestonePage(down, target, { state: 'open' })).kind,
    ).toBe('error');
  });
});

describe('mergeReplies', () => {
  test('no replies is an empty whole, not a throw', () => {
    expect(mergeReplies([])).toEqual({
      repos: [],
      title: '',
      state: '',
      dueOn: null,
      url: null,
      openCount: 0,
      closedCount: 0,
      complete: true,
      current: true,
      readAt: '',
      stale: false,
      items: [],
      pullRequests: {},
      moreUrl: null,
      pages: [],
    });
  });
  test('each repository keeps the address of its own milestone', () => {
    const merged = mergeReplies([
      reply(),
      reply({
        repo: 'alrayyes/web',
        milestone: {
          number: 2,
          title: 'v2',
          state: 'open',
          dueOn: null,
          url: 'https://example.test/web/m/2',
        },
      }),
    ]);
    expect(merged.pages).toEqual([
      { repo: 'alrayyes/api', url: 'https://example.test/m/4' },
      { repo: 'alrayyes/web', url: 'https://example.test/web/m/2' },
    ]);
  });
  test('a repository whose reply has no address is left out of the pages', () => {
    const merged = mergeReplies([
      reply({
        milestone: {
          number: 4,
          title: 'v2',
          state: 'open',
          dueOn: null,
          url: '',
        },
      }),
    ]);
    expect(merged.pages).toEqual([]);
  });
  test('one repository passes through', () => {
    const merged = mergeReplies([reply()]);
    expect(merged.items).toHaveLength(1);
    expect(merged.openCount).toBe(3);
    expect(merged.repos).toEqual(['alrayyes/api']);
  });
  test('several repositories sum the counts and keep every row', () => {
    const merged = mergeReplies([
      reply({ ids: [1, 2] }),
      reply({
        repo: 'alrayyes/web',
        ids: [7],
        openCount: 4,
        closedCount: 1,
        pullRequests: { 'github:alrayyes/web#9': {} as never },
      }),
    ]);
    expect(merged.items.map((i) => i.number)).toEqual([1, 2, 7]);
    expect(merged.openCount).toBe(7);
    expect(merged.closedCount).toBe(3);
    expect(merged.repos).toEqual(['alrayyes/api', 'alrayyes/web']);
    expect(Object.keys(merged.pullRequests)).toEqual(['github:alrayyes/web#9']);
  });
  test('one reply without a closed count leaves the whole without one', () => {
    const merged = mergeReplies([
      reply({ complete: false, closedCount: null }),
      reply({ repo: 'alrayyes/web', closedCount: 4 }),
    ]);
    expect(merged.complete).toBe(false);
    expect(merged.closedCount).toBeNull();
    expect(merged.openCount).toBe(6);
  });
  test('the whole is current only while every reply is', () => {
    const current = reply({ current: true });
    const other = reply({ repo: 'alrayyes/web' });

    expect(mergeReplies([current, current]).current).toBe(true);
    expect(mergeReplies([current, other]).current).toBe(false);
  });
  test('every reply complete gives a closed count and a complete whole', () => {
    const merged = mergeReplies([reply(), reply({ repo: 'alrayyes/web' })]);
    expect(merged.complete).toBe(true);
    expect(merged.closedCount).toBe(4);
  });
  test('the oldest read stands for the whole, and any stale one marks it', () => {
    const merged = mergeReplies([
      reply({ readAt: '2026-12-10T10:00:00Z' }),
      reply({
        readAt: '2026-12-10T09:00:00Z',
        stale: { reason: 'rate_limited' },
      } as never),
    ]);
    expect(merged.readAt).toBe('2026-12-10T09:00:00Z');
    expect(merged.stale).toBe(true);
  });
  test('the forge link of one repository is kept, none for several', () => {
    expect(mergeReplies([reply()]).moreUrl).toBe('https://example.test/m/4');
    expect(
      mergeReplies([reply(), reply({ repo: 'alrayyes/web' })]).moreUrl,
    ).toBeNull();
  });
});

describe('dueFacts', () => {
  const now = Date.parse('2026-12-10T12:00:00Z');
  test('no date says nothing', () => {
    expect(dueFacts(null, 'open', now)).toBeNull();
  });
  test('a future date reads as due', () => {
    expect(dueFacts('2026-12-24T00:00:00Z', 'open', now)).toEqual({
      text: 'Due Dec 24',
      overdue: false,
    });
  });
  test('a past date on an open milestone says how many days', () => {
    expect(dueFacts('2026-12-07T00:00:00Z', 'open', now)).toEqual({
      text: 'Overdue by 3 days',
      overdue: true,
    });
    expect(dueFacts('2026-12-09T00:00:00Z', 'open', now)?.text).toBe(
      'Overdue by 1 day',
    );
  });
  test('a closed milestone is never overdue', () => {
    expect(dueFacts('2026-12-07T00:00:00Z', 'closed', now)?.overdue).toBe(
      false,
    );
  });
});

describe('readText', () => {
  test('says when it was read', () => {
    expect(readText('4 minutes ago')).toBe('Read 4 minutes ago.');
  });
});

describe('summaryOf', () => {
  test('one repository is named, several are counted', () => {
    expect(summaryOf(['alrayyes/api'])).toBe('alrayyes/api');
    expect(summaryOf(['a/b', 'a/c', 'a/d'])).toBe('3 repositories');
  });
});
