// A pull request's CI is the snapshot's answer with the live fold of its jobs
// laid over it, and that is worked out once, in web/src/lib/effective-ci.ts
// (#8114). This fails on code that reads `ci`, `checks`, `failingCi` or
// `queuedOnly` straight off a pull request item (item, pr, pull or
// pullRequest) anywhere else, so a row, a filter and a count can't each
// combine the two on their own. Files not yet moved are in
// effective-ci-allowlist.ts. Comments aren't read; tests and stories are
// skipped. Run by `bun run lint:effective-ci` (lefthook, ci.yml).
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NOT_YET_MOVED } from './effective-ci-allowlist';

// The resolver, and pr-fold.ts, which defines the snapshot it compares with.
export const RESOLVER = [
  'web/src/lib/effective-ci.ts',
  'web/src/lib/pr-fold.ts',
];

const SOURCE = /\.(ts|svelte)$/;
const SKIPPED = /\.(test|stories|component)\.|\/tests\//;
// A receiver that is not itself a property: `state.pr.ci` is filter state.
const READ =
  /(?<![\w.$])(?:item|pr|pull|pullRequest)\??\.(?:ci|checks|failingCi|queuedOnly)\b(?!\s*=[^=])/g;

function withoutComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

// The 1-based lines of `text` that read a CI field off a pull request item.
export function findReads(text: string): number[] {
  const lines: number[] = [];
  withoutComments(text)
    .split('\n')
    .forEach((line, i) => {
      if (line.match(READ)) lines.push(i + 1);
    });
  return lines;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (SOURCE.test(e.name) && !SKIPPED.test(p)) out.push(p);
  }
  return out;
}

// The problems found in the files `read` gives, as lines to print.
export function judge(
  reads: ReadonlyMap<string, number[]>,
  allowed: readonly string[],
): string[] {
  const problems: string[] = [];
  for (const [file, lines] of reads) {
    if (RESOLVER.includes(file) || allowed.includes(file)) continue;
    problems.push(
      `${file}:${lines.join(',')} reads a pull request's CI off the item. ` +
        'Ask effectiveCi in web/src/lib/effective-ci.ts instead (#8114).',
    );
  }
  for (const file of allowed) {
    if (!reads.has(file)) {
      problems.push(
        `${file} no longer reads a pull request's CI off the item: remove it ` +
          'from scripts/effective-ci-allowlist.ts.',
      );
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  const reads = new Map<string, number[]>();
  for (const abs of walk(path.join(root, 'web/src'))) {
    const lines = findReads(readFileSync(abs, 'utf8'));
    if (lines.length > 0) {
      reads.set(path.relative(root, abs).split(path.sep).join('/'), lines);
    }
  }
  const problems = judge(
    reads,
    NOT_YET_MOVED.map((e) => e.file),
  );
  if (problems.length > 0) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
}
