// The motion of an Insights chart (#7423): bars grow and numbers count up on
// the first draw and on a change of period or filter. A live update slides the
// bars and switches the numbers at once, so the page isn't always ticking.
// Reduced motion shows the final values straight away.

const FIRST_MS = 450;
const CHANGE_MS = 300;

// Bar sizes, and the numbers as they read ("40 days", "8").
export type Shown = {
  bars: Record<string, number>;
  texts: Record<string, string>;
};

export type Clock = {
  now: () => number;
  // Runs `run` on the next frame; the result takes it back.
  frame: (run: () => void) => () => void;
};

// A text that starts with a number counts; anything else is a word.
const COUNTED = /^(\d+(?:\.(\d+))?)(.*)$/;

const easeOut = (t: number) => 1 - (1 - t) ** 3;

// The text on the way from `from` to `to`. A new unit counts from zero.
function textAt(from: string | undefined, to: string, p: number): string {
  const end = COUNTED.exec(to);
  if (!end || p >= 1) return to;
  const [, number, decimals = '', rest] = end;
  const start = COUNTED.exec(from ?? '');
  const base = start && start[3] === rest ? Number(start[1]) : 0;
  const value = base + (Number(number) - base) * p;
  return `${value.toFixed(decimals.length)}${rest}`;
}

const same = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.keys(a).every((key) => a[key] === b[key]);

export function createMotion(
  show: (shown: Shown) => void,
  clock: Clock,
  reduced: () => boolean,
) {
  let shown: Shown = { bars: {}, texts: {} };
  let target: Shown = shown;
  let view: string | undefined;
  let drawn = false;
  let cancel: (() => void) | undefined;

  const set = (next: Shown) => {
    shown = next;
    show(next);
  };

  function stop() {
    cancel?.();
    cancel = undefined;
  }

  // `nextView` names what was asked for, the period and the filters: a new
  // answer under the same one is a live update.
  function draw(nextView: string, next: Shown) {
    const live = drawn && nextView === view;
    view = nextView;
    if (same(next.bars, target.bars) && same(next.texts, target.texts)) return;
    target = next;
    stop();

    const ms = drawn ? CHANGE_MS : FIRST_MS;
    drawn ||=
      Object.keys(next.texts).length > 0 ||
      Object.values(next.bars).some((size) => size > 0);
    if (reduced() || !drawn) return set(next);

    const from = shown;
    const started = clock.now();
    const step = () => {
      const t = Math.min(1, (clock.now() - started) / ms);
      if (t >= 1) {
        cancel = undefined;
        return set(next);
      }
      const p = easeOut(t);
      const bars: Shown['bars'] = {};
      for (const [key, size] of Object.entries(next.bars)) {
        const start = from.bars[key] ?? 0;
        bars[key] = start + (size - start) * p;
      }
      const texts: Shown['texts'] = {};
      for (const [key, text] of Object.entries(next.texts))
        texts[key] = live ? text : textAt(from.texts[key], text, p);
      set({ bars, texts });
      cancel = clock.frame(step);
    };
    step();
  }

  return { draw, stop };
}
