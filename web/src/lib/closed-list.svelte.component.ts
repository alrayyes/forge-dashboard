import { flushSync } from 'svelte';
import { expect, test } from 'vitest';
import { closedList } from './closed-list.svelte.js';

// A board holds tens of thousands of closed items. Deep state would wrap each
// one in a proxy, which froze Insights while they landed (#8701).
test('holds the reply’s items as they are, not copies or proxies', async () => {
  const items = [{ number: 1, title: 'One', labels: [{ name: 'bug' }] }];
  let list!: ReturnType<typeof closedList<object>>;
  const stop = $effect.root(() => {
    list = closedList<object>(
      async () => ({
        kind: 'ready',
        reply: { windowDays: 90, filling: false, items },
      }),
      () => 'first',
      () => {},
    );
  });
  flushSync();
  await expect.poll(() => list.current.state).toBe('ready');
  expect(list.current.items).toBe(items);
  stop();
});

test('a read that fails before any has worked says so', async () => {
  let list!: ReturnType<typeof closedList<object>>;
  const stop = $effect.root(() => {
    list = closedList<object>(
      async () => ({ kind: 'error', message: 'no' }),
      () => 'first',
      () => {},
    );
  });
  flushSync();
  await expect.poll(() => list.current.state).toBe('failed');
  stop();
});
