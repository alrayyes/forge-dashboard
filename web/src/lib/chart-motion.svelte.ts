import { onDestroy, untrack } from 'svelte';
import { createMotion, type Shown } from './chart-motion.js';

// One chart's motion in a component. `input` gives what the chart should show
// now; `bar` and `text` give what to draw this frame.
export function chartMotion(input: () => Shown & { view: string }) {
  let shown = $state.raw<Shown>({ bars: {}, texts: {} });
  const motion = createMotion(
    (next) => {
      shown = next;
    },
    {
      now: () => performance.now(),
      frame: (run) => {
        const id = requestAnimationFrame(run);
        return () => cancelAnimationFrame(id);
      },
    },
    () => window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  // Before the DOM update, so a new bar never paints at its full size first.
  $effect.pre(() => {
    const { view, bars, texts } = input();
    untrack(() => motion.draw(view, { bars, texts }));
  });
  onDestroy(motion.stop);

  return {
    bar: (key: string, size: number) => shown.bars[key] ?? size,
    text: (key: string) => shown.texts[key],
  };
}
