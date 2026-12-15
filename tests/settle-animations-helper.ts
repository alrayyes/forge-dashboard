import type { Page } from '@playwright/test';

// The longest to wait for animations to settle. A paused animation, or one
// that never ends, keeps `finished` pending for good; without a cap a journey
// hangs to the test timeout (#7452). A real transition ends in well under a
// second, so the cap only fires on one that won't.
export const SETTLE_CAP_MS = 2_000;

// Let the finite animations finish: a scan or a measurement mid-transition
// reads blended colours and half-grown widths. A looping one never ends and a
// paused one doesn't until someone resumes it, so neither is waited for.
export async function settleAnimations(page: Page) {
  await page.evaluate(async (cap) => {
    const settling = document
      .getAnimations()
      .filter(
        (animation) =>
          animation.playState !== 'paused' &&
          animation.effect?.getComputedTiming().iterations !== Infinity,
      )
      .map((animation) => animation.finished.catch(() => undefined));
    await Promise.race([
      Promise.all(settling),
      new Promise((resolve) => setTimeout(resolve, cap)),
    ]);
  }, SETTLE_CAP_MS);
}
