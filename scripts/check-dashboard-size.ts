// web/src/lib/Dashboard.svelte is being split by job (#5182), which has no
// line limit on purpose. So this is a ratchet, not a cap:
// scripts/dashboard-size-baseline.json holds the file's line count. The file
// may not grow past it, and when it shrinks the baseline has to come down with
// it, so the size can't creep back. `bun scripts/check-dashboard-size.ts
// --update` writes the current count (and refuses to raise it without
// --allow-grow). Run by `bun run lint:dashboard-size`
// (lefthook, ci.yml).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FILE = 'web/src/lib/Dashboard.svelte';
export const BASELINE = 'scripts/dashboard-size-baseline.json';

// What `wc -l` prints: the number of newlines.
export function countLines(text: string): number {
  return text.split('\n').length - 1;
}

// null when the count equals the baseline, else the reason it fails.
export function judge(count: number, baseline: number): string | null {
  if (count > baseline) {
    return (
      `${FILE} has ${count} lines, ${count - baseline} over the baseline of ` +
      `${baseline}. Move a job out of it instead of adding to it (#5182).`
    );
  }
  if (count < baseline) {
    return (
      `${FILE} has ${count} lines, under the baseline of ${baseline}. Good: ` +
      `lower the baseline to ${count} with ` +
      '`bun scripts/check-dashboard-size.ts --update`.'
    );
  }
  return null;
}

function readBaseline(file: string): number {
  let lines: unknown;
  try {
    lines = (JSON.parse(readFileSync(file, 'utf8')) as { lines?: unknown })
      .lines;
  } catch (e) {
    console.error(`cannot read ${BASELINE}: ${(e as Error).message}`);
    process.exit(1);
  }
  if (typeof lines !== 'number' || !Number.isInteger(lines) || lines < 0) {
    console.error(`${BASELINE} needs "lines" to be a whole number`);
    process.exit(1);
  }
  return lines;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // DASHBOARD_SIZE_ROOT lets the tests run against a temp tree.
  const root =
    process.env.DASHBOARD_SIZE_ROOT ??
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const baselineFile = path.join(root, BASELINE);
  const count = countLines(readFileSync(path.join(root, FILE), 'utf8'));
  if (process.argv.includes('--update')) {
    // The baseline only goes down. Raising it takes --allow-grow, so a
    // change that grew the file can't be waved through by re-running this.
    if (existsSync(baselineFile) && !process.argv.includes('--allow-grow')) {
      const old = readBaseline(baselineFile);
      if (count > old) {
        console.error(
          `${FILE} grew from ${old} to ${count} lines: move a job out of it ` +
            '(#5182). Pass --allow-grow only to re-sync after a merge.',
        );
        process.exit(1);
      }
    }
    const next = {
      lines: count,
      see: 'Only goes down while Dashboard.svelte is split by job: #5182',
    };
    writeFileSync(baselineFile, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`wrote ${BASELINE}: ${count}`);
  } else {
    const failure = judge(count, readBaseline(baselineFile));
    if (failure) {
      console.error(failure);
      process.exit(1);
    }
  }
}
