/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { followMilestones } from './milestones-stream';

// The Milestones page follows the dashboard stream only to know when to read
// its list again (#9141).

class FakeSource {
  onmessage: (() => void) | null = null;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 0;
  closed = false;
  private named = new Map<string, () => void>();
  addEventListener(name: string, fn: () => void) {
    this.named.set(name, fn);
  }
  emit(name: string) {
    this.named.get(name)?.();
  }
  // As an EventSource does.
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  fail(readyState = 2) {
    this.readyState = readyState;
    this.onerror?.();
  }
}

function harness() {
  const sources: FakeSource[] = [];
  const waits: number[] = [];
  let retry: (() => void) | null = null;
  let reads = 0;
  const stream = followMilestones(() => reads++, {
    open: () => {
      const source = new FakeSource();
      sources.push(source);
      return source;
    },
    schedule: (fn, ms) => {
      waits.push(ms);
      retry = fn;
      return () => {
        retry = null;
      };
    },
  });
  return {
    sources,
    waits,
    stop: stream.stop,
    answered: stream.answered,
    reads: () => reads,
    last: () => sources.at(-1) as FakeSource,
    pending: () => retry !== null,
    run: () => {
      const fn = retry;
      retry = null;
      fn?.();
    },
  };
}

describe('followMilestones', () => {
  test('reads on a snapshot and on a milestones event', () => {
    const h = harness();
    h.last().onmessage?.();
    h.last().emit('milestones');
    expect(h.reads()).toBe(2);
  });

  test('leaves a stream the browser is reconnecting on its own', () => {
    const h = harness();
    h.last().fail(0);
    expect(h.pending()).toBe(false);
    expect(h.sources).toHaveLength(1);
  });

  test('opens a closed stream again, waiting longer each time', () => {
    const h = harness();
    for (let i = 0; i < 4; i++) {
      h.last().fail();
      h.run();
    }
    expect(h.waits).toEqual([2000, 4000, 8000, 16000]);
    expect(h.sources).toHaveLength(5);
    h.last().emit('milestones');
    expect(h.reads()).toBe(1);
  });

  // A signed-out session is refused every time.
  test('gives up after five closes in a row', () => {
    const h = harness();
    for (let i = 0; i < 6; i++) {
      h.last().fail();
      h.run();
    }
    expect(h.sources).toHaveLength(5);
    expect(h.pending()).toBe(false);
  });

  test('tries again once a read answers', () => {
    const h = harness();
    for (let i = 0; i < 5; i++) {
      h.last().fail();
      h.run();
    }
    h.answered();
    expect(h.sources).toHaveLength(6);
    h.last().fail();
    expect(h.waits.at(-1)).toBe(2000);
  });

  test('opens nothing more for a read while a stream is up or due', () => {
    const h = harness();
    h.answered();
    h.last().fail();
    h.answered();
    expect(h.sources).toHaveLength(1);
  });

  test('starts the wait over once a stream opens', () => {
    const h = harness();
    h.last().fail();
    h.run();
    h.last().onopen?.();
    h.last().fail();
    expect(h.waits).toEqual([2000, 2000]);
  });

  // A read still in flight when the page is left answers after stop.
  test('opens nothing for a read that answers after stop', () => {
    const h = harness();
    h.stop();
    h.answered();
    expect(h.sources).toHaveLength(1);
  });

  test('closes the stream and drops the retry when stopped', () => {
    const h = harness();
    h.last().fail();
    h.stop();
    expect(h.pending()).toBe(false);
    expect(h.last().closed).toBe(true);
  });
});
