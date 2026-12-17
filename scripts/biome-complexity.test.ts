/// <reference types="bun" />
// biome.json turns noExcessiveCognitiveComplexity on at 15, as gocognit is in
// .golangci.yml. A rule that is switched off by a config slip still exits 0, so
// this runs the real biome.json over a throwaway tree: functions over the limit
// in TypeScript and in a component's script block must be reported, ones under
// it must not, and a file on the grandfather list is exempt until it is fixed.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dir, '..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');
// The grandfather list has its own file, so that it can carry comments.
const grandfatherFile = 'biome.grandfathered.jsonc';
const stripComments = (text: string) => text.replace(/^\s*\/\/.*$/gm, '');
const config = JSON.parse(stripComments(read(grandfatherFile))) as {
  overrides: { includes: string[]; linter?: { rules?: unknown } }[];
};

// Nested ifs and loops: each nesting level costs more, so this is well over 15.
const tooComplex = `export function tangled(a: number[], b: number[]): number {
  let n = 0;
  for (const x of a) {
    if (x > 0) {
      for (const y of b) {
        if (y > x) {
          while (n < y) {
            if (n % 2 === 0) {
              n += x;
            } else if (n % 3 === 0) {
              n -= y;
            }
          }
        }
      }
    }
  }
  return n;
}
`;
const simple = `export function plain(a: number): number {\n  return a + 1;\n}\n`;
const inScript = (body: string) =>
  `<script lang="ts">\n${body}\n</script>\n\n<p>probe</p>\n`;

// The grandfather list is the overrides entry that turns the rule off by path.
const grandfathered = config.overrides
  .filter((o) => JSON.stringify(o.linter).includes('"off"'))
  .flatMap((o) => o.includes)
  .filter((p) => p.startsWith('web/'));

const fixtures: Record<string, string> = {
  'lib/new-complex.ts': tooComplex,
  'lib/NewComplex.svelte': inScript(tooComplex),
  'lib/new-simple.ts': simple,
  'lib/NewSimple.svelte': inScript(simple),
};
const exempt = grandfathered
  .find((p) => p.startsWith('web/src/'))
  ?.replace(/^web\/src\//, '');
if (exempt)
  fixtures[exempt] = exempt.endsWith('.svelte')
    ? inScript(tooComplex)
    : tooComplex;

const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'complexity-')));
const reported = new Set<string>();
let exitCode = 0;

beforeAll(() => {
  const write = (rel: string, body: string) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), body);
  };
  // The copy isn't a git checkout, so Biome has no ignore file to read.
  write(
    'biome.json',
    JSON.stringify({
      ...JSON.parse(read('biome.json')),
      vcs: { enabled: false },
    }),
  );
  for (const file of [
    'web/package.json',
    '.editorconfig',
    grandfatherFile,
    'scripts/biome/import-layers.grit',
  ])
    write(file, read(file));
  for (const [file, body] of Object.entries(fixtures))
    write(`web/src/${file}`, body);

  const run = Bun.spawnSync(
    [
      path.join(root, 'node_modules/.bin/biome'),
      'lint',
      '--reporter=json',
      '--max-diagnostics=1000',
      'web/src',
    ],
    { cwd: dir },
  );
  exitCode = run.exitCode;
  if (exitCode > 1)
    throw new Error(run.stdout.toString() + run.stderr.toString());
  for (const d of JSON.parse(run.stdout.toString()).diagnostics as {
    category: string;
    severity: string;
    location: { path: string };
  }[]) {
    if (d.category !== 'lint/complexity/noExcessiveCognitiveComplexity')
      continue;
    if (d.severity === 'error')
      reported.add(path.relative('web/src', d.location.path));
  }
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('the command fails', () => {
  expect(exitCode).toBe(1);
});

test.each(['lib/new-complex.ts', 'lib/NewComplex.svelte'])(
  '%s is over the limit and reported as an error',
  (file) => {
    expect(reported.has(file)).toBe(true);
  },
);

test.each(['lib/new-simple.ts', 'lib/NewSimple.svelte'])(
  '%s is under the limit',
  (file) => {
    expect(reported.has(file)).toBe(false);
  },
);

// With the list empty there is nothing to exempt, so this has no case to run.
test.if(exempt !== undefined)('a grandfathered file is exempt', () => {
  expect(reported.has(exempt as string)).toBe(false);
});

// The list may only shrink: a path that no longer exists is a leftover.
test.each(grandfathered)('%s still exists', (file) => {
  expect(existsSync(path.join(root, file))).toBe(true);
});
