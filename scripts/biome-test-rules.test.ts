/// <reference types="bun" />
// biome.json turns suspicious/noSkippedTests and suspicious/noExportsInTest on
// at error, so a quietly skipped test can't merge. Both belong to Biome's test
// domain, which only switches itself on for jest, mocha, ava or vitest, and this
// repo runs bun:test and Playwright. A config slip would still exit 0, so this
// runs the real biome.json over a throwaway tree: a skip, conditional or not, and
// an export from a test file must be reported, and plain tests must not.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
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

const fixtures: Record<string, string> = {
  'skip-bare.spec.ts': `import { test } from 'bun:test';\ntest.skip('a', () => {});\n`,
  'skip-conditional.spec.ts': `import { test } from '@playwright/test';\ntest('a', () => {\n  test.skip(process.env.CI === '1', 'not on CI');\n});\n`,
  'skip-describe.test.ts': `import { describe } from 'bun:test';\ndescribe.skip('a', () => {});\n`,
  'export-in-test.test.ts': `import { test } from 'bun:test';\nexport const shared = 1;\ntest('a', () => {});\n`,
  'clean.test.ts': `import { expect, test } from 'bun:test';\ntest('a', () => {\n  expect(1).toBe(1);\n});\n`,
};

const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'test-rules-')));
const reported = new Map<string, Set<string>>();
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
    'biome.grandfathered.jsonc',
    'scripts/biome/import-layers.grit',
  ])
    write(file, read(file));
  for (const [file, body] of Object.entries(fixtures))
    write(`probe/${file}`, body);

  const run = Bun.spawnSync(
    [
      path.join(root, 'node_modules/.bin/biome'),
      'lint',
      '--reporter=json',
      '--max-diagnostics=1000',
      'probe',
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
    if (d.severity !== 'error') continue;
    const file = path.relative('probe', d.location.path);
    reported.set(file, (reported.get(file) ?? new Set()).add(d.category));
  }
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('the command fails', () => {
  expect(exitCode).toBe(1);
});

test.each([
  'skip-bare.spec.ts',
  'skip-conditional.spec.ts',
  'skip-describe.test.ts',
])('%s is reported by noSkippedTests', (file) => {
  expect(reported.get(file)?.has('lint/suspicious/noSkippedTests')).toBe(true);
});

test('an export from a test file is reported by noExportsInTest', () => {
  expect(
    reported
      .get('export-in-test.test.ts')
      ?.has('lint/suspicious/noExportsInTest'),
  ).toBe(true);
});

test('a plain test is clean', () => {
  expect(reported.has('clean.test.ts')).toBe(false);
});
