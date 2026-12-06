import { afterAll, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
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

// The command itself, run against a temp root so the real baseline is never
// touched (DASHBOARD_SIZE_ROOT).
const SCRIPT = path.join(import.meta.dir, 'check-dashboard-size.ts');

function tempRoot(fileLines: number, baseline: string | null): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-size-'));
  mkdirSync(path.join(dir, 'web/src/lib'), { recursive: true });
  mkdirSync(path.join(dir, 'scripts'));
  writeFileSync(
    path.join(dir, 'web/src/lib/Dashboard.svelte'),
    '<p></p>\n'.repeat(fileLines),
  );
  if (baseline !== null) {
    writeFileSync(
      path.join(dir, 'scripts/dashboard-size-baseline.json'),
      baseline,
    );
  }
  return dir;
}

const base = (n: number) => `${JSON.stringify({ lines: n, see: '#5182' })}\n`;

function run(dir: string, ...args: string[]) {
  const p = Bun.spawnSync(['bun', SCRIPT, ...args], {
    env: { ...process.env, DASHBOARD_SIZE_ROOT: dir },
  });
  return {
    code: p.exitCode,
    out: `${p.stdout.toString()}${p.stderr.toString()}`,
  };
}

const baselineOf = (dir: string): number =>
  JSON.parse(
    readFileSync(
      path.join(dir, 'scripts/dashboard-size-baseline.json'),
      'utf8',
    ),
  ).lines;

const dirs: string[] = [];
const make = (n: number, b: string | null) => {
  const d = tempRoot(n, b);
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test('cli: a file that grew exits 1 and names the counts', () => {
  const r = run(make(12, base(10)));
  expect(r.code).toBe(1);
  expect(r.out).toContain('12 lines');
  expect(r.out).toContain('baseline of 10');
});

test('cli: a file that shrank exits 1 and says to lower the baseline', () => {
  const r = run(make(8, base(10)));
  expect(r.code).toBe(1);
  expect(r.out).toContain('lower the baseline to 8');
});

test('cli: a file as long as the baseline exits 0', () => {
  expect(run(make(10, base(10))).code).toBe(0);
});

test('cli: --update writes exactly the current count, then the check passes', () => {
  const d = make(7, base(10));
  const u = run(d, '--update');
  expect(u.code).toBe(0);
  expect(baselineOf(d)).toBe(7);
  expect(run(d).code).toBe(0);
});

test('cli: --update without the flag changes nothing', () => {
  const d = make(7, base(10));
  run(d);
  expect(baselineOf(d)).toBe(10);
});

test('cli: --update refuses to raise the baseline', () => {
  const d = make(12, base(10));
  const u = run(d, '--update');
  expect(u.code).toBe(1);
  expect(u.out).toContain('grew');
  expect(baselineOf(d)).toBe(10);
});

test('cli: --update --allow-grow raises it', () => {
  const d = make(12, base(10));
  expect(run(d, '--update', '--allow-grow').code).toBe(0);
  expect(baselineOf(d)).toBe(12);
  expect(run(d).code).toBe(0);
});

test('cli: a missing or invalid baseline exits non-zero', () => {
  expect(run(make(10, null)).code).not.toBe(0);
  expect(run(make(10, 'not json')).code).not.toBe(0);
  expect(run(make(10, '{"lines":"10"}')).code).not.toBe(0);
});
