// Test helpers for CPU-time checks (issue 4812). A wall-clock reading moves with
// the load on the machine: a run that is descheduled for a while takes far
// longer and nothing in the code changed. So each sample is the CPU time the
// process spent (time spent waiting for a core doesn't count), and each check
// takes the fastest of several samples, the least disturbed run.

const SAMPLES = 5;
// The small run can take under a millisecond, where the clock's own jitter
// would decide the ratio. Safe for the markdown check: its small run uses
// about 28 ms of CPU, well above this, so the floor never hides a regression.
const FLOOR_MS = 5;

const cpuMs = () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};

// CPU time in milliseconds of one run. The heap is collected first: the CPU
// time of the collector counts too, and what earlier tests left behind would
// otherwise be charged to whichever run it happens to interrupt.
async function timed(run: () => Promise<unknown> | unknown): Promise<number> {
  Bun.gc(true);
  const start = cpuMs();
  await run();
  return cpuMs() - start;
}

/** The fastest of `samples` timed runs of `run`, of CPU time in milliseconds. */
export async function fastest(
  run: () => Promise<unknown> | unknown,
  samples = SAMPLES,
): Promise<number> {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < samples; i++) {
    best = Math.min(best, await timed(run));
  }
  return best;
}

/**
 * How much longer `run(large)` takes than `run(small)`. Linear work gives about
 * large / small and quadratic work about its square.
 *
 * The two sizes take turns, so both are timed on the same code. Hot code gets
 * compiled while it runs, on a busy machine sometimes late: timing every small
 * run first left them all on the slow code and hid a quadratic render.
 */
export async function growth(
  run: (n: number) => Promise<unknown> | unknown,
  small: number,
  large: number,
  options: { samples?: number; floorMs?: number } = {},
): Promise<number> {
  const { samples = SAMPLES, floorMs = FLOOR_MS } = options;
  await run(Math.max(1, Math.floor(small / 50))); // warm up
  let base = Number.POSITIVE_INFINITY;
  let big = Number.POSITIVE_INFINITY;
  for (let i = 0; i < samples; i++) {
    base = Math.min(base, await timed(() => run(small)));
    big = Math.min(big, await timed(() => run(large)));
  }
  return big / Math.max(base, floorMs);
}
