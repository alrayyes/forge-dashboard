import { expect } from 'vitest';

// A scan mid-transition reads blended colours, so let the finite ones finish.
export const settled = () =>
  expect
    .poll(
      () =>
        document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === 'running' &&
              a.effect?.getComputedTiming().iterations !== Infinity,
          ).length,
    )
    .toBe(0);
