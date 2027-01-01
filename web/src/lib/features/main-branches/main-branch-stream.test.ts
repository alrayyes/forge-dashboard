/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { MainBranches } from '../../main-branches';
import { followMainBranchPage, type StreamSource } from './main-branch-stream';

// The Main branches page takes its rows from the dashboard stream, like the
// other pages, and reads GET /api/v1/main-branches only when the stream is down.

class FakeSource implements StreamSource {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 0;
  closed = false;
  private named = new Map<string, ((event: { data: string }) => void)[]>();
  addEventListener(name: string, fn: (event: { data: string }) => void) {
    this.named.set(name, [...(this.named.get(name) ?? []), fn]);
  }
  emit(name: string, data: unknown) {
    for (const fn of this.named.get(name) ?? [])
      fn({ data: JSON.stringify(data) });
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  send(data: unknown) {
    this.onmessage?.({
      data: typeof data === 'string' ? data : JSON.stringify(data),
    });
  }
  fail() {
    this.readyState = 2;
    this.onerror?.();
  }
}

function harness() {
  const sources: FakeSource[] = [];
  const timers: {
    fn: () => void;
    ms: number;
    live: boolean;
    watchdog: boolean;
  }[] = [];
  // The watchdog is the timer asked for right after a stream is opened.
  let opening = false;
  const pages: MainBranches[] = [];
  const pulls: unknown[][] = [];
  let down = 0;
  let up = 0;
  const stop = followMainBranchPage({
    open: () => {
      const source = new FakeSource();
      sources.push(source);
      opening = true;
      return source;
    },
    onPage: (page) => pages.push(page),
    onPulls: (list) => pulls.push(list),
    onDown: () => down++,
    onUp: () => up++,
    onShown: () => () => {},
    schedule: (fn, ms) => {
      const timer = {
        fn: () => {
          timer.live = false;
          fn();
        },
        ms,
        live: true,
        watchdog: opening,
      };
      opening = false;
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
  });
  const retries = () => timers.filter((t) => !t.watchdog);
  return {
    sources,
    timers,
    retries,
    pages,
    pulls,
    stop,
    down: () => down,
    up: () => up,
  };
}

const PAGE = { generatedAt: 'now', forges: [], branches: [] };

describe('followMainBranchPage', () => {
  test('hands over the page a stream message carries', () => {
    const h = harness();
    h.sources[0].send({ mainBranches: PAGE, pullRequests: [] });
    expect(h.pages).toEqual([PAGE as unknown as MainBranches]);
  });

  test('hands over the pull requests, and each change to one', () => {
    const h = harness();
    const pull = (number: number, updatedAt: string) => ({
      forge: 'github',
      repo: 'a/b',
      number,
      updatedAt,
    });
    h.sources[0].send({
      generatedAt: 'now',
      pullRequests: [pull(1, '2026-01-01T00:00:00Z')],
    });
    h.sources[0].emit('subject', {
      kind: 'pullRequest',
      forge: 'github',
      repo: 'a/b',
      number: 1,
      removed: true,
    });

    expect(h.pulls).toEqual([[pull(1, '2026-01-01T00:00:00Z')], []]);
  });

  test('a changed main branch event changes that row of the page', () => {
    const h = harness();
    const row = (branch: string, ci: string) => ({
      forge: 'github',
      fullName: 'a/b',
      branch,
      ci,
    });
    h.sources[0].send({
      mainBranches: { ...PAGE, branches: [row('main', 'passing')] },
    });
    h.sources[0].emit('subject', {
      kind: 'mainBranch',
      forge: 'github',
      repo: 'a/b',
      branch: 'main',
      removed: false,
      mainBranch: row('main', 'failing'),
    });
    expect(h.pages.at(-1)?.branches).toEqual([row('main', 'failing')] as never);
  });

  test('a removed main branch event drops that row', () => {
    const h = harness();
    h.sources[0].send({
      mainBranches: {
        ...PAGE,
        branches: [{ forge: 'github', fullName: 'a/b', branch: 'main' }],
      },
    });
    h.sources[0].emit('subject', {
      kind: 'mainBranch',
      forge: 'github',
      repo: 'a/b',
      branch: 'main',
      removed: true,
    });
    expect(h.pages.at(-1)?.branches).toEqual([]);
  });

  test('a board event brings the forges and the time of the page', () => {
    const h = harness();
    h.sources[0].send({ mainBranches: PAGE });
    h.sources[0].emit('board', { generatedAt: 'later', forges: [{ id: 'f' }] });
    expect(h.pages.at(-1)).toMatchObject({
      generatedAt: 'later',
      forges: [{ id: 'f' }],
    });
  });

  test('an event that comes before any snapshot is left for the snapshot', () => {
    const h = harness();
    h.sources[0].emit('board', { generatedAt: 'later', forges: [] });
    expect(h.pages).toEqual([]);
  });

  test('ignores a message without the page, and one that is not JSON', () => {
    const h = harness();
    h.sources[0].send({ pullRequests: [] });
    h.sources[0].send('not json');
    expect(h.pages).toEqual([]);
  });

  test('a connection the browser is retrying itself is left alone', () => {
    const h = harness();
    h.sources[0].onerror?.();
    expect(h.down()).toBe(0);
    expect(h.retries()).toEqual([]);
  });

  test('reads once when the browser reconnects a stream by itself', () => {
    const h = harness();
    h.sources[0].onopen?.();
    h.sources[0].onerror?.();
    h.sources[0].onopen?.();
    expect(h.up()).toBe(1);
  });

  test('a closed stream asks for one fallback read and opens again later', () => {
    const h = harness();
    h.sources[0].fail();
    expect(h.down()).toBe(1);
    expect(h.retries().map((t) => t.ms)).toEqual([2000]);
    h.retries()[0].fn();
    expect(h.sources).toHaveLength(2);
  });

  test('waits longer after each close, and starts over once open', () => {
    const h = harness();
    for (let i = 0; i < 4; i++) {
      h.sources[i].fail();
      h.retries()[i].fn();
    }
    expect(h.retries().map((t) => t.ms)).toEqual([2000, 4000, 8000, 16000]);
    h.sources[4].onopen?.();
    h.sources[4].fail();
    expect(h.retries()[4].ms).toBe(2000);
  });

  test('stopping closes the stream and cancels the reopen', () => {
    const h = harness();
    h.sources[0].fail();
    h.stop();
    expect(h.retries()[0].live).toBe(false);
    expect(h.sources[0].closed).toBe(true);
  });

  test('reads again when the stream opens after being down', () => {
    const h = harness();
    h.sources[0].fail();
    h.retries()[0].fn();
    h.sources[1].onopen?.();
    expect(h.up()).toBe(1);
  });

  test('does not read again for the first open', () => {
    const h = harness();
    h.sources[0].onopen?.();
    expect(h.up()).toBe(0);
  });

  test('a stream still connecting after 30 seconds counts as down', () => {
    const h = harness();
    const watchdog = h.timers.find((t) => t.watchdog);
    watchdog?.fn();
    expect(h.down()).toBe(1);
    expect(h.sources[0].closed).toBe(true);
    expect(h.retries().some((t) => t.live && t.ms === 2000)).toBe(true);
  });

  test('a stream that opened is not taken for down by the watchdog', () => {
    const h = harness();
    h.sources[0].onopen?.();
    const watchdog = h.timers.find((t) => t.watchdog);
    expect(watchdog?.live).toBe(false);
  });

  // #6135: this page has no poll to start the stream again, so giving up would
  // leave it behind for good.
  test('keeps trying, no further apart than 30 seconds', () => {
    const h = harness();
    for (let i = 0; i < 8; i++) {
      h.sources[i].fail();
      h.retries()
        .findLast((t) => t.live)
        ?.fn();
    }
    expect(h.sources).toHaveLength(9);
    expect(h.retries().map((t) => t.ms)).toEqual([
      2000, 4000, 8000, 16000, 30000, 30000, 30000, 30000,
    ]);
    // The fallback read stops after five.
    expect(h.down()).toBe(5);
  });
});

// #6135
describe('followMainBranchPage, whether the stream is down', () => {
  test('says so on each error and open, retried by the browser or not', () => {
    const downs: boolean[] = [];
    const sources: FakeSource[] = [];
    const stop = followMainBranchPage({
      open: () => {
        const source = new FakeSource();
        sources.push(source);
        return source;
      },
      onPage: () => {},
      onDown: () => {},
      onUp: () => {},
      onShown: () => () => {},
      onStream: (down) => downs.push(down),
      schedule: () => () => {},
    });
    sources[0].onopen?.();
    sources[0].onerror?.();
    sources[0].onopen?.();
    sources[0].fail();
    expect(downs).toEqual([false, true, false, true]);
    stop();
  });
});

describe('followMainBranchPage when the tab is shown again (#6434)', () => {
  function shown() {
    let fire: () => void = () => {};
    let removed = 0;
    let up = 0;
    const stop = followMainBranchPage({
      open: () => new FakeSource(),
      onPage: () => {},
      onDown: () => {},
      onUp: () => up++,
      schedule: () => () => {},
      onShown: (fn) => {
        fire = fn;
        return () => removed++;
      },
    });
    return { fire: () => fire(), ups: () => up, removed: () => removed, stop };
  }

  test('reads the page once, as after a gap in the stream', () => {
    const h = shown();
    h.fire();
    expect(h.ups()).toBe(1);
  });

  test('stops listening when the page is left', () => {
    const h = shown();
    h.stop();
    expect(h.removed()).toBe(1);
  });
});

// #7762: the server forgot the stream's id, so the page opens a new stream.
test('opens a new stream when the server forgot the stream id', () => {
  const sources: FakeSource[] = [];
  let reopen = () => {};
  const stop = followMainBranchPage({
    open: () => {
      const source = new FakeSource();
      sources.push(source);
      return source;
    },
    onPage: () => {},
    onDown: () => {},
    onUp: () => {},
    onShown: () => () => {},
    schedule: () => () => {},
    onResubscribe: (fn) => {
      reopen = fn;
      return () => {};
    },
  });
  reopen();
  expect(sources).toHaveLength(2);
  expect(sources[0]?.closed).toBe(true);
  stop();
});

// A `needsYou` event carries nothing: the list behind it is read by itself.
describe('followMainBranchPage, what needs the person', () => {
  test('says when to read it again', () => {
    const source = new FakeSource();
    let asked = 0;
    const stop = followMainBranchPage({
      open: () => source,
      onPage: () => {},
      onDown: () => {},
      onUp: () => {},
      onShown: () => () => {},
      onNeedsYou: () => asked++,
      schedule: () => () => {},
    });

    source.emit('needsYou', {});

    expect(asked).toBe(1);
    stop();
  });
});
