import { expect, test } from 'bun:test';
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

test('scans the real web/src without throwing', () => {
  const counts = scanFiles(process.cwd());
  expect(Object.keys(counts).length).toBeGreaterThan(0);
});
