// A search box answers each letter at once and filters after a short pause in
// typing (#8710): filtering a large board takes long enough to hold letters up.

import { DURATION } from '#lib/ui/motion.js';

type After = (run: () => void, ms: number) => () => void;

const realAfter: After = (run, ms) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

export function createSearchPause(
  apply: () => void,
  { after = realAfter }: { after?: After } = {},
) {
  let cancel: (() => void) | undefined;
  const stop = () => {
    cancel?.();
    cancel = undefined;
  };
  const now = () => {
    stop();
    apply();
  };
  return {
    /** The box's new text. An emptied box does not wait. */
    typed(value: string) {
      if (!value) return now();
      stop();
      cancel = after(now, DURATION.searchPause);
    },
    /** Applies what is still waiting, if anything is. */
    flush() {
      if (cancel) now();
    },
  };
}
