import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  compare,
  countForgeNames,
  isExempt,
  scanFiles,
} from './check-forge-names';

test('counts each line that names a forge or product', () => {
  expect(countForgeNames("const a = 1;\nif (forge === 'github') x();")).toBe(1);
  expect(countForgeNames('// Forgejo and GitHub\nconst GH = 1;')).toBe(2);
  expect(countForgeNames('const forgejoAdvisories = 1;')).toBe(1);
  expect(countForgeNames('nothing here\nor here')).toBe(0);
});

test('exempts connection settings, setup, prose pages and tests', () => {
  expect(isExempt('web/src/lib/features/connections/index.ts')).toBe(true);
  expect(isExempt('web/src/routes/setup/+page.svelte')).toBe(true);
  expect(isExempt('web/src/routes/(app)/privacy/+page.svelte')).toBe(true);
  expect(isExempt('web/src/lib/forges.test.ts')).toBe(true);
  expect(isExempt('web/src/lib/Foo.stories.svelte')).toBe(true);
  expect(isExempt('web/src/lib/data/api-schema.d.ts')).toBe(true);
  expect(isExempt('web/src/lib/forge-labels-fixture.ts')).toBe(true);
  expect(isExempt('web/src/lib/changelog-references.ts')).toBe(true);
  expect(isExempt('web/src/lib/wait-chip.ts')).toBe(false);
});

test('a new branch on a forge name fails, a new file with one fails', () => {
  const baseline = { 'web/src/lib/a.ts': 2 };
  expect(compare({ 'web/src/lib/a.ts': 3 }, baseline).failures).toEqual([
    'web/src/lib/a.ts: 3 lines name a forge, the baseline allows 2',
  ]);
  expect(compare({ 'web/src/lib/b.ts': 1 }, baseline).failures[0]).toContain(
    'web/src/lib/b.ts: 1 line',
  );
});

test('holds the line: same counts pass, fewer asks for a lower baseline', () => {
  const baseline = { 'web/src/lib/a.ts': 2 };
  expect(compare({ 'web/src/lib/a.ts': 2 }, baseline)).toEqual({
    failures: [],
    stale: [],
  });
  expect(compare({ 'web/src/lib/a.ts': 1 }, baseline).stale).toEqual([
    'web/src/lib/a.ts: 1 now, baseline says 2',
  ]);
  expect(compare({}, baseline).stale).toEqual([
    'web/src/lib/a.ts: 0 now, baseline says 2',
  ]);
});

test('matches the short forms GH and FJ as whole words only', () => {
  expect(countForgeNames('const FJ = 1;')).toBe(1);
  expect(countForgeNames('const gh = 1;')).toBe(1);
  expect(countForgeNames('const FJX = 1; const HIGH = 2;')).toBe(0);
});

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'forge-names-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

test('scanFiles counts offending source files and skips the rest', () => {
  const root = tree({
    'web/src/lib/one.ts': "const a = 'github';\nconst b = 'forgejo';\n",
    'web/src/lib/single.svelte': '<p>GitHub</p>\n',
    'web/src/lib/clean.ts': 'const a = 1;\n',
    'web/src/lib/notes.md': 'GitHub\n',
    'web/src/lib/one.test.ts': "'github'\n",
    'web/src/lib/features/connections/x.ts': "'github'\n",
    'web/src/routes/setup/+page.svelte': 'Forgejo\n',
    'web/src/lib/deep/er/two.js': "'gitea'\n",
  });
  try {
    expect(scanFiles(root)).toEqual({
      'web/src/lib/one.ts': 2,
      'web/src/lib/single.svelte': 1,
      'web/src/lib/deep/er/two.js': 1,
    });
  } finally {
    rmSync(root, { recursive: true });
  }
});

// The CLI takes its root from where the script sits, so run a copy of it.
function cli(files: Record<string, string>, args: string[] = []) {
  const root = tree(files);
  mkdirSync(path.join(root, 'scripts'), { recursive: true });
  copyFileSync(
    path.join(import.meta.dir, 'check-forge-names.ts'),
    path.join(root, 'scripts/check-forge-names.ts'),
  );
  const run = spawnSync(
    'bun',
    [path.join(root, 'scripts/check-forge-names.ts'), ...args],
    { encoding: 'utf8' },
  );
  return { root, run };
}

test('the command exits 0 when counts match the baseline', () => {
  const { root, run } = cli({
    'web/src/lib/a.ts': "'github'\n",
    'scripts/forge-names-baseline.json': '{"web/src/lib/a.ts":1}',
  });
  try {
    expect(run.status).toBe(0);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test('the command exits 1 on a new line and on a stale baseline', () => {
  const grew = cli({
    'web/src/lib/a.ts': "'github'\n'forgejo'\n",
    'scripts/forge-names-baseline.json': '{"web/src/lib/a.ts":1}',
  });
  const shrank = cli({
    'web/src/lib/a.ts': 'const a = 1;\n',
    'scripts/forge-names-baseline.json': '{"web/src/lib/a.ts":1}',
  });
  try {
    expect(grew.run.status).toBe(1);
    expect(grew.run.stderr).toContain('web/src/lib/a.ts: 2 lines name');
    expect(shrank.run.status).toBe(1);
    expect(shrank.run.stderr).toContain('lower the baseline');
  } finally {
    rmSync(grew.root, { recursive: true });
    rmSync(shrank.root, { recursive: true });
  }
});

test('--update writes the counts, sorted, and the check then passes', () => {
  const { root, run } = cli(
    {
      'web/src/lib/b.ts': "'github'\n",
      'web/src/lib/a.ts': "'forgejo'\n'github'\n",
      'scripts/forge-names-baseline.json': '{}',
    },
    ['--update'],
  );
  try {
    expect(run.status).toBe(0);
    const written = readFileSync(
      path.join(root, 'scripts/forge-names-baseline.json'),
      'utf8',
    );
    expect(written).toBe(
      '{\n  "web/src/lib/a.ts": 2,\n  "web/src/lib/b.ts": 1\n}\n',
    );
    const again = spawnSync(
      'bun',
      [path.join(root, 'scripts/check-forge-names.ts')],
      { encoding: 'utf8' },
    );
    expect(again.status).toBe(0);
  } finally {
    rmSync(root, { recursive: true });
  }
});
