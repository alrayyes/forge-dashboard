import { expect, test } from 'bun:test';
import { createSearchPause } from './search-pause.js';

// A clock that runs nothing until told to.
function harness() {
  const waiting = new Set<() => void>();
  let applied = 0;
  const pause = createSearchPause(() => applied++, {
    after: (run) => {
      waiting.add(run);
      return () => waiting.delete(run);
    },
  });
  return {
    pause,
    applied: () => applied,
    elapse: () => {
      for (const run of [...waiting]) {
        waiting.delete(run);
        run();
      }
    },
  };
}

test('letters typed in quick succession apply once, after the pause', () => {
  const h = harness();
  h.pause.typed('f');
  h.pause.typed('fi');
  expect(h.applied()).toBe(0);
  h.elapse();
  expect(h.applied()).toBe(1);
});

test('flush applies what is waiting at once, and only once', () => {
  const h = harness();
  h.pause.typed('f');
  h.pause.flush();
  h.elapse();
  h.pause.flush();
  expect(h.applied()).toBe(1);
});

test('an emptied box applies without the pause', () => {
  const h = harness();
  h.pause.typed('f');
  h.pause.typed('');
  expect(h.applied()).toBe(1);
  h.elapse();
  expect(h.applied()).toBe(1);
});
