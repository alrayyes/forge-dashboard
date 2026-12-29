// How long the longest task of each step may take, and the judgement over a
// run's measurements. TARGET_MS is what every step should meet. A limit is
// above it by the room the shared runner needs, and a step known to freeze
// names its ticket. Limits only come down: lower them with the change that
// makes a page faster. CONTRIBUTING.md has the procedure.

export const TARGET_MS = 500;
export const RATES = ['1x', '4x'] as const;
export type Rate = (typeof RATES)[number];

export type Limit = { '1x': number; '4x': number; ticket?: string };
export type Measurement = { step: string; rate: Rate; ms: number };

export const LIMITS: Record<string, Limit> = {
  'insights: open': { '1x': 1000, '4x': 1500 },
  'insights: to Pull requests': { '1x': 1000, '4x': 1500 },
  'insights: back to Issues': { '1x': 1000, '4x': 1500 },
  'insights: to Pull requests again': { '1x': 1000, '4x': 1500 },
  'insights: search': { '1x': 1000, '4x': 1500 },
  'issues: open': { '1x': 1000, '4x': 2500 },
  'issues: search': { '1x': 1000, '4x': 2500 },
  'pull requests: open': { '1x': 1000, '4x': 2500 },
  'pull requests: search': { '1x': 500, '4x': 1500 },
  'milestones: open': { '1x': 500, '4x': 1000 },
  'milestones: search': { '1x': 500, '4x': 2000 },
  'branches: open': { '1x': 500, '4x': 1000 },
  'bots: open': { '1x': 500, '4x': 1500 },
  'releases: open': { '1x': 500, '4x': 1500 },
};
export const STEPS = Object.keys(LIMITS);

// The limits for a runner slower than the one they were set on. It only
// loosens: a factor under 1 would be a second way to lower a limit.
export function scaled(
  limits: Record<string, Limit>,
  factor: string | undefined,
): Record<string, Limit> {
  const by = Number(factor ?? 1);
  if (!(by >= 1 && Number.isFinite(by)))
    throw new Error(`PERF_LIMIT_SCALE must be 1 or more, not "${factor}"`);
  return Object.fromEntries(
    Object.entries(limits).map(([step, limit]) => [
      step,
      { ...limit, '1x': limit['1x'] * by, '4x': limit['4x'] * by },
    ]),
  );
}

// A limit is worth lowering when the run used under a quarter of it: less
// than that is the noise of a shared runner.
const SLACK = 0.25;

export function judge(
  measured: Measurement[],
  limits: Record<string, Limit> = LIMITS,
  rates: readonly Rate[] = RATES,
) {
  const failures: string[] = [];
  const overTarget: string[] = [];
  const canLower: string[] = [];
  for (const [step, limit] of Object.entries(limits)) {
    for (const rate of rates) {
      const at = `${step} at ${rate}`;
      const found = measured.find((m) => m.step === step && m.rate === rate);
      if (!found) {
        failures.push(`${at}: not measured`);
        continue;
      }
      const max = limit[rate];
      if (found.ms > max) {
        failures.push(`${at}: longest task ${found.ms} ms, limit ${max} ms`);
      } else if (found.ms > TARGET_MS) {
        overTarget.push(
          `${at}: ${found.ms} ms, over the ${TARGET_MS} ms target${limit.ticket ? ` (${limit.ticket})` : ''}`,
        );
      }
      if (limit.ticket && found.ms < max * SLACK) {
        canLower.push(`${at}: limit ${max} ms, measured ${found.ms} ms`);
      }
    }
  }
  for (const m of measured) {
    if (!(m.step in limits)) {
      failures.push(
        `${m.step} at ${m.rate}: no limit in scripts/perf-board/limits.ts`,
      );
    }
  }
  return { failures, overTarget, canLower };
}
