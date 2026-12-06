// web/src/lib/Dashboard.svelte is being split by job (#5182), which has no
// line limit on purpose. So this is a ratchet, not a cap:
// scripts/dashboard-size-baseline.json holds the file's line count. The file
// may not grow past it, and when it shrinks the baseline has to come down with
// it, so the size can't creep back. `bun scripts/check-dashboard-size.ts
// --update` writes the current count. Run by `bun run lint:dashboard-size`
// (lefthook, ci.yml).
import { readFileSync, writeFileSync } from 'node:fs';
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const count = countLines(readFileSync(path.join(root, FILE), 'utf8'));
  if (process.argv.includes('--update')) {
    const next = {
      lines: count,
      see: 'Only goes down while Dashboard.svelte is split by job: #5182',
    };
    writeFileSync(
      path.join(root, BASELINE),
      `${JSON.stringify(next, null, 2)}\n`,
    );
    console.log(`wrote ${BASELINE}: ${count}`);
  } else {
    const { lines } = JSON.parse(
      readFileSync(path.join(root, BASELINE), 'utf8'),
    ) as { lines: number };
    const failure = judge(count, lines);
    if (failure) {
      console.error(failure);
      process.exit(1);
    }
  }
}
