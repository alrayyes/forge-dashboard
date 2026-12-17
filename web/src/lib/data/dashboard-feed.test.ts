/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createDashboardFeed, type FeedEnv } from './dashboard-feed';

type Snapshot = {
  n: number;
  pullRequests?: { forge: string; repo: string; number: number; t?: string }[];
};

class FakeSource {
  static CLOSED = 2;
  readyState = 0;
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  listeners = new Map<string, (e: { data: string }) => void>();
  addEventListener(name: string, fn: (e: { data: string }) => void) {
    this.listeners.set(name, fn);
  }
  emit(name: string, data: unknown) {
    this.listeners.get(name)?.({ data: JSON.stringify(data) });
  }
  constructor(readonly url: string) {}
  close() {
    this.closed = true;
    this.readyState = FakeSource.CLOSED;
  }
  fail() {
    this.readyState = FakeSource.CLOSED;
    this.onerror?.();
  }
}

type Call = { url: string; init: RequestInit };

function harness(
  opts: { noEventSource?: boolean; onShown?: FeedEnv['onShown'] } = {},
) {
  let now = 0;
  let ids = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const calls: Call[] = [];
  const waiting: {
    resolve: (r: Response) => void;
    reject: (e: Error) => void;
  }[] = [];
  const sources: FakeSource[] = [];
  const applied: [Snapshot, boolean | undefined, number | undefined][] = [];
  const failures: [string, boolean, () => void][] = [];
  const restarts: boolean[] = [];
  const heard: number[] = [];
  const downs: boolean[] = [];
  const forgotten: { reopen: () => void } = { reopen: () => {} };
  const state = { draftsQuery: '', forges: true, expired: 0 };
  const Source = class extends FakeSource {
    constructor(url: string) {
      super(url);
      sources.push(this);
    }
  } as unknown as typeof EventSource;

  const env: FeedEnv = {
    fetch: (url, init) => {
      calls.push({ url, init });
      return new Promise((resolve, reject) => {
        waiting.push({ resolve, reject });
        init.signal?.addEventListener('abort', () =>
          reject(new Error('aborted')),
        );
      });
    },
    setTimeout: (fn, ms) => {
      timers.set(++ids, { at: now + ms, fn });
      return ids as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (id) => {
      timers.delete(id as unknown as number);
    },
    now: () => now,
    EventSource: () => (opts.noEventSource ? undefined : Source),
    onShown: opts.onShown,
  };

  const feed = createDashboardFeed<Snapshot>(
    {
      withDrafts: (url) => `${url}${state.draftsQuery}`,
      draftsOn: () => state.draftsQuery !== '',
      hasForges: () => state.forges,
      apply: (data, userAsked, startedSeq) =>
        applied.push([data, userAsked, startedSeq]),
      readFailed: (err, timedOut, retry) =>
        failures.push([err.message, timedOut, retry]),
      sessionExpired: () => {
        state.expired++;
      },
      streamUrl: (url) => `${url}#viewer`,
      attachStream: () => {},
      streamForgotten: (reopen) => {
        forgotten.reopen = reopen;
        return () => {};
      },
      restarting: (on) => restarts.push(on),
      heard: () => heard.push(now),
      streamDown: (down) => downs.push(down),
    },
    env,
  );

  const flush = () => new Promise<void>((r) => setImmediate(r));
  const answer = async (body: unknown = { n: 1 }, init?: ResponseInit) => {
    waiting.shift()?.resolve(new Response(JSON.stringify(body), init));
    await flush();
  };
  const refuse = async () => {
    waiting.shift()?.reject(new Error('offline'));
    await flush();
  };
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers]
        .filter(([, t]) => t.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
      await flush();
    }
    now = end;
  };

  return {
    feed,
    forgotten,
    state,
    calls,
    applied,
    failures,
    restarts,
    heard,
    downs,
    sources,
    listenerNames: (i: number) => [...sources[i].listeners.keys()],
    timers,
    answer,
    refuse,
    advance,
    toNextPoll: () => advance(feed.nextPollAt - now),
  };
}

const headers = (c: Call) => c.init.headers as Record<string, string>;

describe('the first read and the poll', () => {
  test('the first read is not marked as a background read', async () => {
    const h = harness();
    h.feed.start();
    expect(h.calls[0].url).toBe('/api/v1/dashboard');
    expect(headers(h.calls[0])).toEqual({ Accept: 'application/json' });
    await h.answer({ n: 7 });
    expect(h.applied).toEqual([[{ n: 7 }, false, 1]]);
  });

  test('the poll is timed from the first answer, not from the start', async () => {
    const h = harness();
    h.feed.start();
    await h.advance(15_000);
    expect(h.calls).toHaveLength(1);
    await h.answer();
    expect(h.feed.nextPollAt).toBe(25_000);
    await h.advance(9999);
    expect(h.calls).toHaveLength(1);
    await h.advance(1);
    expect(h.calls).toHaveLength(2);
    expect(headers(h.calls[1])['X-Background-Read']).toBe('true');
  });

  test('a poll read still out holds the next one back, whatever the advice', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    await h.advance(10_000);
    h.feed.followReadInterval(1);
    await h.advance(5000);
    expect(h.calls).toHaveLength(2);
    await h.answer();
    await h.advance(1000);
    expect(h.calls).toHaveLength(3);
  });

  test('new advice re-arms the poll, the same advice does not', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    h.feed.followReadInterval(30);
    expect(h.feed.nextPollAt).toBe(30_000);
    await h.advance(20_000);
    h.feed.followReadInterval(30);
    expect(h.feed.nextPollAt).toBe(30_000);
    await h.advance(10_000);
    expect(h.calls).toHaveLength(2);
  });

  test('a failed read is reported with a retry the user asks for', async () => {
    const h = harness();
    h.feed.start();
    await h.refuse();
    expect(h.failures.map(([m, t]) => [m, t])).toEqual([['offline', false]]);
    h.failures[0][2]();
    // The retry is the user's: no abort signal, not a background read.
    expect(h.calls[1].init.signal).toBeUndefined();
    expect(headers(h.calls[1])['X-Background-Read']).toBeUndefined();
    await h.answer();
    expect(h.applied[0][1]).toBe(true);
  });

  test('the poll starts after a first read that failed', async () => {
    const h = harness();
    h.feed.start();
    await h.refuse();
    await h.advance(10_000);
    expect(h.calls).toHaveLength(2);
  });

  test('a read nobody asked for gives up after 20 seconds', async () => {
    const h = harness();
    h.feed.start();
    await h.advance(20_000);
    expect(h.failures.map(([m, t]) => [m, t])).toEqual([['aborted', true]]);
  });

  test('a 401 sends the page to sign in', async () => {
    const h = harness();
    h.feed.start();
    await h.answer({}, { status: 401 });
    expect(h.state.expired).toBe(1);
    expect(h.failures[0][0]).toBe('session expired');
    expect(h.applied).toEqual([]);
  });
});

describe('the forced reads', () => {
  test('refreshNow posts, applies as user asked and answers the cooldown', async () => {
    const h = harness();
    let wrapped = 0;
    const done = h.feed.refreshNow((draw) => {
      wrapped++;
      draw();
    });
    expect(h.calls[0].url).toBe('/api/v1/dashboard/refresh');
    expect(h.calls[0].init.method).toBe('POST');
    expect(h.calls[0].init.body).toBe('{"reread":true}');
    expect(new Headers(h.calls[0].init.headers).get('Content-Type')).toBe(
      'application/json',
    );
    await h.answer({ n: 2 }, { headers: { 'Retry-After': '9' } });
    expect(await done).toBe(9);
    expect(wrapped).toBe(1);
    expect(h.applied).toEqual([[{ n: 2 }, true, 1]]);
  });

  test('refreshNow answers undefined after a fetch, and names a refusal', async () => {
    const h = harness();
    const done = h.feed.refreshNow();
    await h.answer();
    expect(await done).toBeUndefined();
    const refused = h.feed.refreshNow().catch((e: Error) => e.message);
    await h.answer({}, { status: 503 });
    expect(await refused).toBe('backend answered 503');
  });

  test('refreshQuietly leaves the cached answers alone', async () => {
    const h = harness();
    const done = h.feed.refreshQuietly();
    expect(h.calls[0].init.body).toBeUndefined();
    await h.answer();
    await done;
  });

  test('refreshQuietly applies an answer and swallows a failure', async () => {
    const h = harness();
    const done = h.feed.refreshQuietly();
    await h.answer({ n: 3 });
    await done;
    expect(h.applied).toEqual([[{ n: 3 }, true, 1]]);
    const failed = h.feed.refreshQuietly();
    await h.refuse();
    expect(await failed).toBeUndefined();
    const refused = h.feed.refreshQuietly();
    await h.answer({}, { status: 500 });
    await refused;
    expect(h.applied).toHaveLength(1);
  });

  // #6431: an answer given inside the cooldown is the old snapshot.
  test('refreshQuietly asks again after Retry-After and draws that', async () => {
    const h = harness();
    const done = h.feed.refreshQuietly();
    await h.answer({ n: 1 }, { headers: { 'Retry-After': '3' } });
    expect(h.applied).toEqual([]);
    await h.advance(3000);
    await h.answer({ n: 2 });
    await done;
    expect(h.applied.map(([data]) => data)).toEqual([{ n: 2 }]);
  });

  test('refreshQuietly draws inside the wrapper it is given', async () => {
    const h = harness();
    // How many snapshots were applied on entering and on leaving the wrapper.
    const seen: number[] = [];
    const done = h.feed.refreshQuietly((draw) => {
      seen.push(h.applied.length);
      draw();
      seen.push(h.applied.length);
    });
    await h.answer();
    await done;
    expect(seen).toEqual([0, 1]);
  });

  test('read applies what it returns', async () => {
    const h = harness();
    const done = h.feed.read();
    expect(h.feed.seq).toBe(1);
    await h.answer({ n: 4 });
    expect(await done).toEqual({ n: 4 });
    expect(h.applied).toEqual([[{ n: 4 }, false, 1]]);
  });

  // The page's own timed read says nothing about a person being here.
  test('read can say it is a background one', async () => {
    const h = harness();
    const done = h.feed.read(true);
    expect(headers(h.calls[0])['X-Background-Read']).toBe('true');
    await h.answer({ n: 4 });
    await done;
  });
});

describe('the stream', () => {
  test('opens after an answer, and only with a forge to stream', async () => {
    const h = harness();
    h.state.forges = false;
    h.feed.start();
    expect(h.sources).toHaveLength(0);
    await h.answer();
    expect(h.sources).toHaveLength(0);
    h.state.forges = true;
    await h.advance(10_000);
    await h.answer();
    expect(h.sources.map((s) => s.url)).toEqual([
      '/api/v1/dashboard/stream#viewer',
    ]);
    await h.advance(10_000);
    await h.answer();
    expect(h.sources).toHaveLength(1);
  });

  test('a message feeds the same handler, and a malformed one is ignored', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    h.sources[0].onmessage?.({ data: 'not json' });
    h.sources[0].onmessage?.({ data: '{"n":5}' });
    expect(h.applied.slice(1)).toEqual([[{ n: 5 }, undefined, undefined]]);
  });

  const pr = (number: number, t = 'a') => ({
    forge: 'f',
    repo: 'o/r',
    number,
    t,
  });

  test('after the first whole snapshot, the stream is applied by subject', async () => {
    const h = harness();
    h.feed.start();
    await h.answer({ n: 1, pullRequests: [pr(1), pr(2)] });
    const source = h.sources[0];
    source.onmessage?.({
      data: JSON.stringify({ n: 2, pullRequests: [pr(1)] }),
    });
    expect(h.applied).toHaveLength(2);
    source.emit('subject', {
      kind: 'pullRequest',
      forge: 'f',
      repo: 'o/r',
      number: 1,
      removed: false,
      pullRequest: pr(1, 'b'),
    });
    expect(h.applied).toHaveLength(3);
    expect(h.applied[2][0]).toEqual({ n: 2, pullRequests: [pr(1, 'b')] });
    source.emit('subject', {
      kind: 'pullRequest',
      forge: 'f',
      repo: 'o/r',
      number: 1,
      removed: true,
    });
    expect(h.applied[3][0]).toEqual({ n: 2, pullRequests: [] });
    // The server sends a whole snapshot only on connect and reconnect, so one
    // that follows named events is a reconnect by the browser, and applies.
    source.onmessage?.({
      data: JSON.stringify({ n: 3, pullRequests: [pr(9)] }),
    });
    expect(h.applied[4][0]).toEqual({ n: 3, pullRequests: [pr(9)] });
  });

  test('a board event replaces the facts and keeps the rows', async () => {
    const h = harness();
    h.feed.start();
    await h.answer({ n: 1, pullRequests: [pr(1)] });
    h.sources[0].emit('board', { openIssueCount: 4 });
    expect(h.applied[1][0]).toMatchObject({
      pullRequests: [pr(1)],
      openIssueCount: 4,
    });
  });

  test('a malformed or unknown event is ignored', async () => {
    const h = harness();
    h.feed.start();
    await h.answer({ n: 1 });
    h.sources[0].listeners.get('subject')?.({ data: 'not json' });
    h.sources[0].emit('subject', {
      kind: 'discussion',
      forge: 'f',
      removed: false,
    });
    h.sources[0].emit('subject', null);
    expect(h.listenerNames(0)).toEqual(['subject', 'board', 'restarting']);
    expect(h.applied).toHaveLength(1);
  });

  test('events apply to the newest snapshot, however it arrived', async () => {
    const h = harness();
    h.feed.start();
    await h.answer({ n: 1, pullRequests: [pr(1)] });
    await h.toNextPoll();
    await h.answer({ n: 2, pullRequests: [pr(1), pr(2)] });
    h.sources[0].emit('subject', {
      kind: 'pullRequest',
      forge: 'f',
      repo: 'o/r',
      number: 2,
      removed: true,
    });
    expect(h.applied[2][0]).toEqual({ n: 2, pullRequests: [pr(1)] });
  });

  test('a new connection starts from a whole snapshot again', async () => {
    const h = harness();
    h.feed.start();
    await h.answer({ n: 1 });
    h.sources[0].emit('board', { n: 2 });
    h.sources[0].onmessage?.({ data: '{"n":9}' });
    h.sources[0].fail();
    await h.advance(2000);
    h.sources[1].onmessage?.({ data: '{"n":3}' });
    expect(h.applied.map((a) => a[0].n)).toEqual([1, 2, 9, 3]);
    expect(h.sources[1].listeners.size).toBe(3);
  });

  test('a closed stream is reopened after a growing wait, five times at most', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    h.feed.followReadInterval(300);
    let opened = 1;
    for (const wait of [2000, 4000, 8000, 16_000]) {
      h.sources[opened - 1].fail();
      await h.advance(wait - 1);
      expect(h.sources).toHaveLength(opened);
      await h.advance(1);
      expect(h.sources).toHaveLength(++opened);
    }
    h.sources[opened - 1].fail();
    await h.advance(60_000);
    expect(h.sources).toHaveLength(opened);
    // The next answered read starts it again.
    await h.toNextPoll();
    await h.answer();
    expect(h.sources).toHaveLength(opened + 1);
  });

  test('a poll answered during the wait does not reopen it early', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    h.feed.followReadInterval(1);
    h.sources[0].fail();
    await h.advance(1000);
    await h.answer();
    expect(h.sources).toHaveLength(1);
    await h.advance(1000);
    expect(h.sources).toHaveLength(2);
  });

  test('a late error from a replaced stream is ignored', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    h.state.draftsQuery = '?includeDrafts=true';
    h.feed.draftsChanged();
    await h.answer();
    h.sources[0].onerror?.();
    // Had it counted, the live stream's own failure would wait twice as long.
    h.sources[1].fail();
    await h.advance(2000);
    expect(h.sources).toHaveLength(3);
  });

  test('an open stream resets the wait', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    h.feed.followReadInterval(300);
    h.sources[0].fail();
    await h.advance(2000);
    h.sources[1].onopen?.();
    h.sources[1].fail();
    await h.advance(2000);
    expect(h.sources).toHaveLength(3);
  });

  // #7762
  test('opens a new stream, closing the old one, when the server forgot it', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    h.forgotten.reopen();
    expect(h.sources).toHaveLength(2);
    expect(h.sources[0].closed).toBe(true);
    expect(h.sources[1].closed).toBe(false);
  });

  test('a changed drafts choice reopens the stream and reads again', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    h.feed.draftsChanged();
    expect(h.calls).toHaveLength(1);
    h.state.draftsQuery = '?includeDrafts=true';
    h.feed.draftsChanged();
    expect(h.sources[0].closed).toBe(true);
    expect(h.sources[1].url).toContain('includeDrafts=true');
    expect(h.calls[1].url).toBe('/api/v1/dashboard?includeDrafts=true');
    expect(h.calls[1].init.signal).toBeUndefined();
  });

  test('a browser without EventSource keeps polling', async () => {
    const h = harness({ noEventSource: true });
    h.feed.start();
    await h.answer();
    await h.advance(10_000);
    expect(h.calls).toHaveLength(2);
    expect(h.failures).toEqual([]);
  });

  test('stop ends the poll, the retry and the stream', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    h.feed.stop();
    expect(h.sources[0].closed).toBe(true);
    expect(h.timers.size).toBe(0);
  });

  test('a read answered after stop arms nothing', async () => {
    const h = harness();
    h.feed.start();
    h.feed.stop();
    await h.answer();
    expect(h.sources).toHaveLength(0);
    expect(h.timers.size).toBe(0);
  });

  test('a poll read answered after stop arms nothing', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    await h.toNextPoll();
    expect(h.calls).toHaveLength(2);
    h.feed.stop();
    await h.answer();
    expect(h.timers.size).toBe(0);
  });
});

describe('the restarting event', () => {
  async function open() {
    const h = harness();
    h.feed.start();
    await h.answer();
    return h;
  }

  test('the exact shape tells the page the server is restarting', async () => {
    const h = await open();
    h.sources[0].emit('restarting', { restarting: true });
    expect(h.restarts).toEqual([true]);
  });

  test.each([
    {},
    { restarting: false },
    { restarting: 'true' },
    { restarting: true, extra: 1 },
    [true],
    null,
    'restarting',
  ])('data that is not exactly that shape is ignored: %p', async (data) => {
    const h = await open();
    h.sources[0].emit('restarting', data);
    expect(h.restarts).toEqual([]);
  });

  test('data that is not JSON is ignored', async () => {
    const h = await open();
    h.sources[0].listeners.get('restarting')?.({ data: 'nope' });
    expect(h.restarts).toEqual([]);
  });

  test('it says nothing about subject events: they are still followed', async () => {
    const h = await open();
    h.sources[0].emit('restarting', { restarting: true });
    h.sources[0].onmessage?.({ data: JSON.stringify({ n: 2 }) });
    expect(h.applied.at(-1)?.[0]).toEqual({ n: 2 });
  });

  test('the state clears when the stream reconnects, and not before', async () => {
    const h = await open();
    h.sources[0].emit('restarting', { restarting: true });
    h.sources[0].fail();
    expect(h.restarts).toEqual([true]);
    await h.advance(2000);
    expect(h.sources).toHaveLength(2);
    expect(h.restarts).toEqual([true]);
    h.sources[1].onopen?.();
    expect(h.restarts).toEqual([true, false]);
  });

  test('a stream that opens with nothing restarting says nothing', async () => {
    const h = await open();
    h.sources[0].onopen?.();
    expect(h.restarts).toEqual([]);
  });
});

// #6135: the live control needs to know when nothing arrives.
describe('what the page hears about the connection', () => {
  test('says each answered read was heard, and no failed one', async () => {
    const h = harness({ noEventSource: true });
    h.feed.start();
    await h.answer();
    expect(h.heard.length).toBe(1);
    await h.toNextPoll();
    await h.refuse();
    expect(h.heard.length).toBe(1);
  });

  test('says the stream is down on an error and up on open', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    const source = h.sources[0];
    // The browser retrying by itself counts: nothing arrives meanwhile.
    source.onerror?.();
    expect(h.downs).toEqual([true]);
    source.onopen?.();
    expect(h.downs).toEqual([true, false]);
    source.fail();
    expect(h.downs).toEqual([true, false, true]);
  });

  test('a stream event that changes nothing is still heard', async () => {
    const h = harness();
    h.feed.start();
    await h.answer();
    h.sources[0].emit('board', {});
    expect(h.heard.length).toBe(2);
  });
});

describe('a tab shown again (#6434)', () => {
  function withShown() {
    let fire: () => void = () => {};
    let removed = 0;
    const h = harness({
      onShown: (fn) => {
        fire = fn;
        return () => removed++;
      },
    });
    return { h, fire: () => fire(), removed: () => removed };
  }

  test('reads the snapshot at once, as the poll does, so rows wait for the pointer', async () => {
    const { h, fire } = withShown();
    h.feed.start();
    await h.answer();
    const before = h.calls.length;

    fire();
    await h.answer();

    expect(h.calls.length).toBe(before + 1);
    expect(h.applied.at(-1)?.[1]).toBe(false);
  });

  test('adds no second read while one is out', async () => {
    const { h, fire } = withShown();
    h.feed.start();
    await h.answer();
    const before = h.calls.length;

    fire();
    fire();

    expect(h.calls.length).toBe(before + 1);
  });

  test('stops listening with the feed', () => {
    const { h, removed } = withShown();
    h.feed.start();
    h.feed.stop();
    expect(removed()).toBe(1);
  });
});
