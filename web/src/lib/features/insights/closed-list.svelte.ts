import { untrack } from 'svelte';
import type { Fetcher } from '#lib/milestone-issues.js';
import type { ClosedOptions, ClosedRead, ClosedRow } from './closed-items.js';

// What one closed list holds on the page: read again with each new answer of
// the dashboard read, so a close that lands, or a first fill that finishes,
// shows without a reload. A failed read keeps what an earlier one brought
// (#7420). Call it while a component is being set up: it starts effects.
export function closedList(
  read: (doFetch: Fetcher, options?: ClosedOptions) => Promise<ClosedRead>,
  // The dashboard answer to read after; undefined while that read is pending.
  after: () => string | null | undefined,
  signedOut: () => void,
  // The title box's term. Titles are read as soon as it holds one, and left out
  // again from the next answer after it is emptied (#8702).
  term: () => string = () => '',
) {
  // Raw, and replaced whole on each answer: a board holds tens of thousands of
  // closed items, and deep state froze the page wrapping each in a proxy
  // (#8701).
  let current = $state.raw<{
    state: 'loading' | 'ready' | 'failed';
    items: ClosedRow[];
    filling: boolean;
    windowDays: number;
    // Whether the items held carry their titles, and whether asking for them
    // failed.
    titled: boolean;
    titlesFailed: boolean;
  }>({
    state: 'loading',
    items: [],
    filling: false,
    windowDays: 90,
    titled: false,
    titlesFailed: false,
  });
  let asked = 0;
  let askedTitles = false;
  let held: string | null = null;

  // What is left when a read fails. The next letter asks for titles again.
  function fail(wanted: boolean) {
    askedTitles = false;
    if (current.state !== 'ready') current = { ...current, state: 'failed' };
    else if (wanted) current = { ...current, titlesFailed: true };
  }

  async function load() {
    const mine = ++asked;
    const wanted = !!term();
    askedTitles = wanted;
    if (wanted && current.titlesFailed)
      current = { ...current, titlesFailed: false };
    const answer = await read((url, init) => fetch(url, init), {
      titles: wanted,
      held,
    });
    if (mine !== asked || answer.kind === 'unchanged') return;
    if (answer.kind === 'signed-out') return signedOut();
    if (answer.kind === 'error') return fail(wanted);
    held = answer.etag;
    current = {
      state: 'ready',
      ...answer.reply,
      titled: answer.titled,
      titlesFailed: false,
    };
  }

  $effect(() => {
    if (after() === undefined) return;
    untrack(load);
  });
  // Follows the term, not only whether there is one, so that typing on after a
  // failed read asks again.
  $effect(() => {
    if (!term()) return;
    untrack(() => {
      if (after() !== undefined && !askedTitles) load();
    });
  });

  return {
    get current() {
      return current;
    },
  };
}
