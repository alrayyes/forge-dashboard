import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { body, json, LIST, ready } from '../../data/milestones-page-fixture';
import MilestonesPage from './MilestonesPage.svelte';

// When the Milestones page reads the list again (#9141): when the stream says
// so, and on a timer only for a forge that can't push every change.

const realFetch = window.fetch;
const realEventSource = window.EventSource;

class FakeStream {
  static opened: FakeStream[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 0;
  closed = false;
  listeners = new Map<string, ((event: { data: string }) => void)[]>();

  constructor(readonly url: string) {
    FakeStream.opened.push(this);
  }
  addEventListener(name: string, listener: (event: { data: string }) => void) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  close() {
    this.closed = true;
  }
  say(name: string) {
    for (const listener of this.listeners.get(name) ?? []) {
      listener({ data: '{}' });
    }
  }
  snapshot() {
    this.onmessage?.({ data: '{}' });
  }
}

const stream = () => FakeStream.opened.at(-1) as FakeStream;

const forges = (...pushed: boolean[]) =>
  pushed.map((p, i) => ({
    forge: i === 0 ? 'github' : 'forgejo',
    readable: true,
    pushed: p,
  }));

let reads = 0;
let title = 'Before';
let status = 200;

async function open(pushed: boolean[] = [true]) {
  window.fetch = (async () => {
    reads += 1;
    return status === 200
      ? json(body([{ ...LIST[0], title }], { forges: forges(...pushed) }))
      : json({ error: 'could not load milestones' }, status);
  }) as unknown as typeof fetch;
  const rendered = render(MilestonesPage);
  await rendered;
  await expect.element(ready()).toBeVisible();
  await expect.poll(() => reads).toBe(1);
  return rendered;
}

// Long enough for a read that was asked for to have been made.
const settle = () => vi.advanceTimersByTimeAsync(0);
const aMinute = () => vi.advanceTimersByTimeAsync(60_000);
const shows = (text: string) =>
  expect.element(page.getByText(text, { exact: true })).toBeVisible();

beforeEach(() => {
  reads = 0;
  title = 'Before';
  status = 200;
  FakeStream.opened = [];
  window.EventSource = FakeStream as unknown as typeof EventSource;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
});

afterEach(() => {
  vi.useRealTimers();
  window.fetch = realFetch;
  window.EventSource = realEventSource;
  document.body.replaceChildren();
});

test('reads the list again when the stream says milestones changed', async () => {
  await open();
  await shows('Before');
  title = 'After';

  stream().say('milestones');

  await shows('After');
});

test('does not read the list for any other event', async () => {
  await open();

  for (const name of ['subject', 'board', 'needsYou', 'restarting']) {
    stream().say(name);
  }
  await settle();

  expect(reads).toBe(1);
});

test('reads the list again after the snapshot of each connection', async () => {
  await open();

  stream().snapshot();
  await expect.poll(() => reads).toBe(2);

  stream().onerror?.();
  stream().onopen?.();
  stream().snapshot();
  await expect.poll(() => reads).toBe(3);
});

test('makes no timed read when every forge pushes its changes', async () => {
  await open([true]);

  await aMinute();

  expect(reads).toBe(1);
});

test('reads on a timer while a forge cannot push its changes', async () => {
  await open([true, false]);

  await aMinute();

  await expect.poll(() => reads).toBe(2);
});

test('tries a read that failed again on the timer', async () => {
  await open();
  status = 500;
  stream().say('milestones');
  await expect.poll(() => reads).toBe(2);
  status = 200;
  title = 'After';

  await aMinute();

  await shows('After');
});

test('follows the stream again once a read answers after giving up', async () => {
  await open();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  for (let i = 0; i < 5; i++) {
    stream().readyState = 2;
    stream().onerror?.();
    await vi.advanceTimersByTimeAsync(30_000);
  }
  vi.useRealTimers();
  expect(FakeStream.opened).toHaveLength(5);

  document.dispatchEvent(new Event('visibilitychange'));

  await expect.poll(() => FakeStream.opened).toHaveLength(6);
});

test('closes the stream when the page is left', async () => {
  const rendered = await open();

  await rendered.unmount();

  expect(stream().closed).toBe(true);
});
