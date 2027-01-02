import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// The ⓘ means one thing: a button that opens an explanation (#5883). Only the
// shared InfoButton may draw it, so a status, a warning or a link to docs can
// never borrow the mark.

const here = import.meta.dir;
const root = path.join(here, '..');
const MARKS = /ⓘ|ℹ|info-circle|InfoCircle|\bcircle-info\b|icon-info/i;
// The component, its test and this file, which name the marks.
const ALLOWED = new Set([
  'lib/ui/InfoButton.svelte',
  'lib/ui/InfoButton.component.ts',
  'lib/info-mark.test.ts',
]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(full);
    return /\.(svelte|ts|css)$/.test(entry.name) &&
      !entry.name.endsWith('.d.ts')
      ? [full]
      : [];
  });
}

test('no source file but InfoButton draws an info mark', () => {
  const offenders = sources(root)
    .map((file) => path.relative(root, file))
    .filter((file) => !ALLOWED.has(file))
    .filter((file) => MARKS.test(readFileSync(path.join(root, file), 'utf8')));

  expect(
    offenders,
    'Use <InfoButton> from lib/ui/InfoButton.svelte: the ⓘ is only ever a button that opens an explanation.',
  ).toEqual([]);
});
