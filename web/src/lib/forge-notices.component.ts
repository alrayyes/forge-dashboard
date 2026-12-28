import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { forgeNotices } from './forge-notices.svelte.js';

const realFetch = window.fetch;
const item = { forge: 'forgejo', repo: 'sandbox/dotfiles', number: 61 };
const notice = {
  forge: 'forgejo',
  fullName: 'sandbox/dotfiles',
  number: 61,
  kinds: ['mention'],
};

let asked = 0;
let answer: () => Response;
const listed =
  (...notifications: object[]) =>
  () =>
    Response.json({ forgejo: 'on', notifications });
const status = (code: number) => () => new Response('', { status: code });

beforeEach(() => {
  asked = 0;
  answer = listed(notice);
  window.fetch = (async () => {
    asked++;
    return answer();
  }) as unknown as typeof fetch;
});
afterEach(() => {
  forgeNotices.reset();
  window.fetch = realFetch;
  vi.useRealTimers();
});

test('marks nothing before the first good read', () => {
  expect(forgeNotices.markFor(item)).toBeNull();
});

test('keeps its marks when a later read fails, and says why', async () => {
  await forgeNotices.read();
  answer = status(500);
  await forgeNotices.read();

  expect(forgeNotices.markFor(item)).toBe('Mentions you');
  expect(forgeNotices.problem).not.toBe('');
});

test('a refused read takes the marks away and is no problem', async () => {
  await forgeNotices.read();
  answer = status(403);
  await forgeNotices.read();

  expect(forgeNotices.markFor(item)).toBeNull();
  expect(forgeNotices.problem).toBe('');
});

test('asks every minute while polled, one timer for all who ask', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  const first = forgeNotices.poll();
  const second = forgeNotices.poll();

  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).toBe(1);

  first();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).toBe(2);

  second();
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked).toBe(2);
});

test('reads again when the stream says so, only while polled', () => {
  const source = new EventTarget();
  forgeNotices.follow(source);

  source.dispatchEvent(new Event('needsYou'));
  expect(asked).toBe(0);

  const stop = forgeNotices.poll();
  source.dispatchEvent(new Event('needsYou'));
  source.dispatchEvent(new Event('open'));
  expect(asked).toBe(2);
  stop();
});

test('says nothing about reading the list before a read answers', () => {
  expect(forgeNotices.readable).toBeUndefined();
});

test.each([
  ['a list', listed(), true],
  [
    'no grant',
    () => Response.json({ forgejo: 'off', notifications: [] }),
    false,
  ],
  ['a refused read', status(403), false],
  ['a failed read', status(500), false],
])('after %s, says whether it could be read', async (_, reply, readable) => {
  answer = reply;
  await forgeNotices.read();

  expect(forgeNotices.readable).toBe(readable);
});

test('tells a listener each list it reads', async () => {
  const heard: number[] = [];
  const stop = forgeNotices.listen((list) => heard.push(list.length));

  await forgeNotices.read();
  stop();
  await forgeNotices.read();

  expect(heard).toEqual([1]);
});
