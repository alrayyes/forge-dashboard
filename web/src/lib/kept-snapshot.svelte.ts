import {
  forgetKeptAnswer,
  type KeptAnswer,
  keepAnswer,
  keptRows,
  readKeptAnswer,
} from './kept-snapshot';
import type { TabStorage } from './tab-storage';
import { tabStorage } from './tab-storage';

// What the page draws before its first answer, and whether it still does.
// `from` is the time of the kept snapshot on screen; null once an answer from
// the server has replaced it, or when nothing was kept.
const state = $state<{ from: string | null }>({ from: null });

// A stream message is an answer too, and the snapshot is large: it is written
// at most this often, and the newest is written as the page is left.
const WRITE_EVERY_MS = 2000;
let pending: KeptAnswer | null = null;
let wroteAt = 0;
let leaving = false;
// Set once the session is gone: an answer that lands after that is the last
// visitor's, and must not be written back as the page is left.
let ended = false;

function flush(storage: TabStorage | undefined) {
  if (!pending || ended) return;
  keepAnswer(pending, storage);
  pending = null;
  wroteAt = Date.now();
}

export const keptSnapshot = {
  get from() {
    return state.from;
  },
  // On mount, before the first read: draws the kept snapshot through the same
  // handler an answer takes, so the rows come up as they did when it was kept.
  show<S extends KeptAnswer>(
    draw: (answer: S) => void,
    storage: TabStorage | undefined = tabStorage(),
  ) {
    const kept = readKeptAnswer<S>(storage);
    if (!kept) return;
    keptRows.painted = true;
    try {
      draw(kept);
    } catch {
      keptRows.painted = false;
      // A copy this page cannot draw is not worth keeping: wait for the
      // first answer instead.
      this.forget(storage);
      ended = false;
      return;
    }
    state.from = kept.generatedAt;
  },
  // The session checked out: what is kept is this visitor's again.
  resume() {
    ended = false;
  },
  // An answer from the server: it replaces the kept one on screen and on disk.
  fresh(answer: KeptAnswer, storage: TabStorage | undefined = tabStorage()) {
    state.from = null;
    if (ended) return;
    pending = answer;
    if (!leaving && typeof window !== 'undefined') {
      leaving = true;
      window.addEventListener('pagehide', () => flush(tabStorage()));
    }
    if (Date.now() - wroteAt >= WRITE_EVERY_MS) flush(storage);
  },
  flush,
  // The session is gone: no row is the next visitor's to see.
  forget(storage: TabStorage | undefined = tabStorage()) {
    ended = true;
    keptRows.painted = false;
    state.from = null;
    pending = null;
    forgetKeptAnswer(storage);
  },
  reset() {
    keptRows.painted = false;
    ended = false;
    state.from = null;
    pending = null;
    wroteAt = 0;
  },
};
