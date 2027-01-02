import { cues, DURATION, prefersReducedMotion } from './motion.js';

// The search's marks flash once when the typing pauses (#8468). It starts from
// the pause and takes the marks then on the page, so a live update that draws a
// mark later plays nothing.

type After = (run: () => void, ms: number) => () => void;

const realAfter: After = (run, ms) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

/** Returns what each keystroke in a search box calls. */
export function createMarkFlash({
  after = realAfter,
  reduced = prefersReducedMotion,
} = {}) {
  let cancel: (() => void) | undefined;
  return () => {
    cancel?.();
    cancel = after(() => {
      if (reduced()) return;
      for (const mark of document.querySelectorAll<HTMLElement>(
        'mark.search-mark',
      ))
        cues.play(mark, 'data-flash', DURATION.markFlash);
    }, DURATION.markPause);
  };
}
