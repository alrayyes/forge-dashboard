import { untrack } from 'svelte';
import type { ClosedRead } from './closed-items.js';
import type { Fetcher } from './milestone-issues.js';

// What one closed list holds on the page: read again with each new answer of
// the dashboard read, so a close that lands, or a first fill that finishes,
// shows without a reload. A failed read keeps what an earlier one brought
// (#7420). Call it while a component is being set up: it starts an effect.
export function closedList<Item>(
  read: (doFetch: Fetcher) => Promise<ClosedRead<Item>>,
  // The dashboard answer to read after; undefined while that read is pending.
  after: () => string | null | undefined,
  signedOut: () => void,
) {
  // Raw, and replaced whole on each answer: a board holds tens of thousands of
  // closed items, and deep state froze the page wrapping each in a proxy
  // (#8701).
  let current = $state.raw<{
    state: 'loading' | 'ready' | 'failed';
    items: Item[];
    filling: boolean;
    windowDays: number;
  }>({ state: 'loading', items: [], filling: false, windowDays: 90 });
  let asked = 0;

  async function load() {
    const mine = ++asked;
    const answer = await read((url, init) => fetch(url, init));
    if (mine !== asked) return;
    if (answer.kind === 'signed-out') return signedOut();
    if (answer.kind === 'error') {
      if (current.state !== 'ready') current = { ...current, state: 'failed' };
      return;
    }
    const { items, filling, windowDays } = answer.reply;
    current = { state: 'ready', items, filling, windowDays };
  }

  $effect(() => {
    if (after() === undefined) return;
    untrack(load);
  });

  return {
    get current() {
      return current;
    },
  };
}
