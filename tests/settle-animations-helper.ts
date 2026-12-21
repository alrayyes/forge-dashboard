import type { Page } from '@playwright/test';

// The longest to wait for animations to settle. A paused animation, or one
// that never ends, keeps `finished` pending for good; without a cap a journey
// hangs to the test timeout (#7452). A real transition ends in well under a
// second, so the cap only fires on one that won't.
export const SETTLE_CAP_MS = 2_000;

// Let the finite animations finish: a scan or a measurement mid-transition
// reads blended colours and half-grown widths. A looping one never ends and a
// paused one doesn't until someone resumes it, so neither is waited for.
//
// One pass isn't enough: settling one animation can start the next (a
// re-render after a response, a transition that sets off another), and a scan
// between the two reads the blend. So it looks again until none is left or the
// cap is spent (`capMs` raises it for a fade as long as the default). Whatever
// still runs at the cap is named in the return value and on stderr, so a hang that only shows on a busy runner says which
// animation it was, not just that the step timed out.
export async function settleAnimations(
  page: Page,
  capMs: number = SETTLE_CAP_MS,
): Promise<string[]> {
  const left = await page.evaluate(async (cap) => {
    const running = () =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState !== 'paused' &&
            animation.playState !== 'finished' &&
            animation.effect?.getComputedTiming().iterations !== Infinity,
        );
    const describe = (animation: Animation) => {
      const effect = animation.effect as KeyframeEffect | null;
      const target = effect?.target;
      const pseudo = effect?.pseudoElement ?? '';
      const name =
        (animation as CSSTransition).transitionProperty ??
        (animation as CSSAnimation).animationName ??
        'script';
      const where =
        target instanceof Element
          ? `${target.tagName.toLowerCase()}${target.id ? `#${target.id}` : ''}${pseudo}`
          : 'pseudo-element';
      return `${name} on ${where} (${animation.playState})`;
    };
    const deadline = performance.now() + cap;
    let pending = running();
    while (pending.length > 0 && performance.now() < deadline) {
      await Promise.race([
        Promise.all(
          pending.map((animation) => animation.finished.catch(() => undefined)),
        ),
        new Promise((resolve) =>
          setTimeout(resolve, Math.max(0, deadline - performance.now())),
        ),
      ]);
      pending = running();
    }
    return pending.map(describe);
  }, capMs);
  if (left.length > 0) {
    console.warn(`settleAnimations gave up on: ${left.join('; ')}`);
  }
  return left;
}
