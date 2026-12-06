import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { countLines, judge } from './check-dashboard-size';

test('a file longer than the baseline fails, naming file, baseline and count', () => {
  const msg = judge(10907, 10906);
  expect(msg).toContain('web/src/lib/Dashboard.svelte');
  expect(msg).toContain('10906');
  expect(msg).toContain('10907');
});

test('a file shorter than the baseline fails and says to lower it', () => {
  const msg = judge(10800, 10906);
  expect(msg).toContain('10800');
  expect(msg).toContain('lower');
});

test('a file as long as the baseline passes', () => {
  expect(judge(10906, 10906)).toBeNull();
});

test('counts lines the way wc -l does', () => {
  expect(countLines('a\nb\n')).toBe(2);
  expect(countLines('a\nb')).toBe(1);
  expect(countLines('')).toBe(0);
});

test('the committed baseline is the file as it stands', () => {
  const root = path.join(import.meta.dir, '..');
  const baseline = JSON.parse(
    readFileSync(
      path.join(root, 'scripts/dashboard-size-baseline.json'),
      'utf8',
    ),
  ) as { lines: number; see: string };
  expect(baseline.see).toContain('#5182');
  const text = readFileSync(
    path.join(root, 'web/src/lib/Dashboard.svelte'),
    'utf8',
  );
  expect(judge(countLines(text), baseline.lines)).toBeNull();
});
