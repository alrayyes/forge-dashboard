// Motion shared by the pages that move things: how long it lasts, how it
// eases, and whether the reader asked for none. A new cue takes its numbers
// from here, so the dashboard moves to one clock (#7896, #7423).
//
// A cue is a mark on an element (a data attribute) that the stylesheet turns
// into a colour fade. The length and easing reach the stylesheet as custom
// properties, so the fade and the clean-up below can't disagree.

export const DURATION = {
  // A changed row's bar and tint (NN/g: indirect changes get slow fades).
  rowCue: 2000,
  // A changed pill's ring.
  pillCue: 1200,
} as const;

const EASE_OUT = 'cubic-bezier(0.2, 0, 0.2, 1)';
// One step at the end: the colour holds, then goes at once. A colour change
// and not movement, so WCAG 2.3.3 is met.
const INSTANT = 'steps(1, end)';

export function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

export function easing(reduced: boolean): string {
  return reduced ? INSTANT : EASE_OUT;
}

type After = (run: () => void, ms: number) => () => void;

const realAfter: After = (run, ms) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

// How long past the animation the mark stays, so the last frame is drawn.
const GRACE_MS = 50;

export function createCues(
  after: After = realAfter,
  reduced: () => boolean = prefersReducedMotion,
) {
  const running = new WeakMap<HTMLElement, Map<string, () => void>>();

  // Puts `mark` on `el` for `ms`. Playing it again restarts it.
  function play(el: HTMLElement, mark: string, ms: number) {
    const marks = running.get(el) ?? new Map<string, () => void>();
    running.set(el, marks);
    marks.get(mark)?.();
    el.removeAttribute(mark);
    void el.offsetWidth;
    el.style.setProperty('--cue-ms', `${ms}ms`);
    el.style.setProperty('--cue-ease', easing(reduced()));
    el.setAttribute(mark, '');
    const stop = after(() => {
      el.removeAttribute(mark);
      marks.delete(mark);
      if (marks.size === 0) {
        el.style.removeProperty('--cue-ms');
        el.style.removeProperty('--cue-ease');
      }
    }, ms + GRACE_MS);
    marks.set(mark, stop);
  }

  return { play };
}

export const cues = createCues();
