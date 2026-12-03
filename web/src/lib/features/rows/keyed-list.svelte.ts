// What the two keyed lists share: the board's code is not Svelte's, so it says
// what a list holds and reads the rows straight after.

import { flushSync, type mount, unmount } from 'svelte';
import { uniqueKeys } from '#lib/ui/unique-keys.js';

export function createKeyedList<L extends { key: string }>(
  // Mounts the list component, which reads what it holds from `lines`.
  mountList: (lines: () => L[]) => ReturnType<typeof mount>,
) {
  let lines = $state.raw<L[]>([]);
  let part: ReturnType<typeof mount> | undefined;

  // Each line's key is numbered, so that two of one name are both drawn.
  function numbered(next: L[]) {
    const keys = uniqueKeys(next.map((line) => line.key));
    return next.map((line, i) => ({ ...line, key: keys[i] }));
  }

  function put(next: L[]) {
    lines = next;
    if (!part) {
      part = mountList(() => lines);
      return;
    }
    // The board reads the rows in this turn. The flush runs whatever else on
    // the page is waiting too: a fault in that is reported, and does not stop
    // the board (#5265).
    try {
      flushSync();
    } catch (error) {
      reportError(error);
    }
  }

  return {
    /** Draws the list as `next` has it, keeping the lines that stay. */
    draw(next: L[]) {
      put(numbered(next));
    },
    /** Draws these lines again where they stand; one not listed is ignored. */
    replace(next: L[]) {
      const fresh = new Map(next.map((line) => [line.key, line]));
      put(
        lines.map((line) => {
          const found = fresh.get(line.key.slice(line.key.indexOf(':') + 1));
          return found ? { ...found, key: line.key } : line;
        }),
      );
    },
    destroy() {
      if (part) void unmount(part);
      part = undefined;
    },
  };
}
