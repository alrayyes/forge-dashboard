import { flushSync } from 'svelte';
import { expect, test } from 'vitest';
import type { ClosedOptions, ClosedRead, ClosedRow } from './closed-items.js';
import { closedList } from './closed-list.svelte.js';

const row = (title: string): ClosedRow => ({
  forge: 'github',
  repo: 'somebody/app',
  title,
  author: 'pia',
  authorAvatarUrl: '',
  labels: [{ name: 'bug', color: 'd73a4a' }],
  createdAt: Date.parse('2026-09-01T00:00:00.000Z'),
  closedAt: Date.parse('2026-09-02T00:00:00.000Z'),
  updatedAt: Date.parse('2026-09-02T00:00:00.000Z'),
});

const ready = (
  items: ClosedRow[],
  { etag = 'a', titled = false } = {},
): ClosedRead => ({
  kind: 'ready',
  etag,
  titled,
  reply: { windowDays: 90, filling: false, items },
});

// A list in a page whose dashboard answer and title box the test moves.
function start(
  read: (options: ClosedOptions) => Promise<ClosedRead>,
  { term = '' } = {},
) {
  const page = $state({ answer: 'first', term });
  const asked: ClosedOptions[] = [];
  let list!: ReturnType<typeof closedList>;
  const stop = $effect.root(() => {
    list = closedList(
      (_, options = {}) => {
        asked.push(options);
        return read(options);
      },
      () => page.answer,
      () => {},
      () => page.term,
    );
  });
  flushSync();
  const set = (next: Partial<typeof page>) => {
    Object.assign(page, next);
    flushSync();
  };
  return { list, page, asked, stop, set };
}

// A board holds tens of thousands of closed items. Deep state would wrap each
// one in a proxy, which froze Insights while they landed (#8701).
test('holds the reply’s items as they are, not copies or proxies', async () => {
  const items = [row('')];
  const { list, stop } = start(async () => ready(items));
  await expect.poll(() => list.current.state).toBe('ready');
  expect(list.current.items).toBe(items);
  stop();
});

test('a read that fails before any has worked says so', async () => {
  const { list, stop } = start(async () => ({ kind: 'error', message: 'no' }));
  await expect.poll(() => list.current.state).toBe('failed');
  stop();
});

test('keeps what it holds, untouched, when the reply hasn’t changed', async () => {
  const { list, asked, set, stop } = start(async ({ held }) =>
    held ? { kind: 'unchanged' } : ready([row('')]),
  );
  await expect.poll(() => list.current.state).toBe('ready');
  const before = list.current;
  set({ answer: 'second' });
  await expect.poll(() => asked.length).toBe(2);
  await Promise.resolve();
  expect(asked[1]).toEqual({ titles: false, held: 'a' });
  expect(list.current).toBe(before);
  stop();
});

test('asks for titles once they’re wanted, once for a whole term', async () => {
  const { list, asked, set, stop } = start(async ({ titles }) =>
    ready([row(titles ? 'Fix' : '')], { etag: String(titles), titled: titles }),
  );
  await expect.poll(() => list.current.state).toBe('ready');
  expect(list.current.titled).toBe(false);
  set({ term: 'f' });
  await expect.poll(() => list.current.titled).toBe(true);
  set({ term: 'fi' });
  set({ term: '' });
  set({ term: 'fix' });
  expect(asked.map((o) => o.titles)).toEqual([false, true]);
  // The next dashboard answer asks only for what the box needs then.
  set({ term: '', answer: 'second' });
  await expect.poll(() => list.current.titled).toBe(false);
  set({ term: 'f' });
  await expect.poll(() => list.current.titled).toBe(true);
  expect(asked.map((o) => o.titles)).toEqual([false, true, false, true]);
  stop();
});

test('a term held from the start is asked for with titles, once', async () => {
  const { list, asked, stop } = start(
    async () => ready([row('Fix')], { titled: true }),
    { term: 'fix' },
  );
  await expect.poll(() => list.current.state).toBe('ready');
  expect(asked.map((o) => o.titles)).toEqual([true]);
  stop();
});

test('says when the titles couldn’t be read, and the next letter asks again', async () => {
  let fail = true;
  const { list, set, stop } = start(async ({ titles }) =>
    titles && fail
      ? { kind: 'error', message: 'no' }
      : ready([row('')], { titled: titles }),
  );
  await expect.poll(() => list.current.state).toBe('ready');
  set({ term: 'f' });
  await expect.poll(() => list.current.titlesFailed).toBe(true);
  expect(list.current.state).toBe('ready');
  fail = false;
  set({ term: 'fi' });
  await expect.poll(() => list.current.titled).toBe(true);
  expect(list.current.titlesFailed).toBe(false);
  stop();
});
