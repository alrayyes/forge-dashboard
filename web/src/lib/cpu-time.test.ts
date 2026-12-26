/// <reference types="bun" />
import { describe, expect, spyOn, test } from 'bun:test';
import { fastest, growth } from './cpu-time';

// https://github.com/alrayyes/forge-dashboard/issues/4812
// A timing check must not fail because the machine was busy while it ran,
// and must still fail for a render that goes quadratic.

const burn = (iterations: number) => {
  let sink = 0;
  for (let i = 0; i < iterations; i++) sink += i & 1;
  return sink;
};

// 8x the input: linear work takes about 8x as long, quadratic about 64x.
const SMALL = 400;
const LARGE = 3200;
const LIMIT = 24;
const OPTIONS = { floorMs: 0.1 };

describe('growth', () => {
  test('stays under the limit for linear work', async () => {
    const linear = async (n: number) => {
      burn(n * 5000);
    };
    expect(await growth(linear, SMALL, LARGE, OPTIONS)).toBeLessThan(LIMIT);
  }, 30_000);

  test('goes past the limit for quadratic work', async () => {
    const quadratic = async (n: number) => {
      for (let i = 0; i < n; i++) burn(n * 8);
    };
    expect(await growth(quadratic, SMALL, LARGE, OPTIONS)).toBeGreaterThan(
      LIMIT,
    );
  }, 30_000);

  // The engine compiles hot code in the background, and on a busy machine that
  // can land only after every small run is over. The large runs then use the
  // faster code, the ratio shrinks and a quadratic render reads as linear.
  test('goes past the limit when the work speeds up part way', async () => {
    let compiled = false;
    const quadratic = async (n: number) => {
      const cost = compiled ? 8 : 48;
      for (let i = 0; i < n; i++) burn(n * cost);
      if (n === LARGE) compiled = true;
    };
    expect(await growth(quadratic, SMALL, LARGE, OPTIONS)).toBeGreaterThan(
      LIMIT,
    );
  }, 30_000);

  test('does not count time spent waiting for a core', async () => {
    const stalls = new Set([2, 4, 7, 9]);
    let calls = 0;
    const linear = async (n: number) => {
      burn(n * 5000);
      // A descheduled process burns no CPU but takes wall time.
      if (stalls.has(++calls)) await Bun.sleep(200);
    };
    expect(await growth(linear, SMALL, LARGE, OPTIONS)).toBeLessThan(LIMIT);
  }, 30_000);

  // Unit tests share one heap. Without this, the collector walks what earlier
  // tests left behind during whichever sample happens to trigger it, and a
  // linear render reads as super-linear.
  test('collects garbage before each sample, outside the timing', async () => {
    const events: (string | number)[] = [];
    // A slow collection, as on a full heap. Timed, it would swamp both sizes.
    const gc = spyOn(Bun, 'gc').mockImplementation(() => {
      events.push('collect');
      burn(20_000_000);
      return 0;
    });
    try {
      const quadratic = async (n: number) => {
        events.push(n);
        for (let i = 0; i < n; i++) burn(n * 8);
      };
      expect(
        await growth(quadratic, SMALL, LARGE, { ...OPTIONS, samples: 2 }),
      ).toBeGreaterThan(LIMIT);
    } finally {
      gc.mockRestore();
    }
    // The first run is the warm up, which is not timed.
    expect(events.slice(1)).toEqual([
      ...['collect', SMALL, 'collect', LARGE],
      ...['collect', SMALL, 'collect', LARGE],
    ]);
  }, 30_000);

  test('ignores one heavy sample at the large size', async () => {
    let large = 0;
    const linear = async (n: number) => {
      burn(n * 5000 * (n === LARGE && ++large === 2 ? 20 : 1));
    };
    expect(await growth(linear, SMALL, LARGE, OPTIONS)).toBeLessThan(LIMIT);
  }, 30_000);
});

describe('fastest', () => {
  test('is the quickest of the samples, not the first', async () => {
    let calls = 0;
    const took = await fastest(async () => {
      burn(++calls === 1 ? 50_000_000 : 1000);
    });
    expect(calls).toBeGreaterThan(1);
    expect(took).toBeLessThan(20);
  });
});
