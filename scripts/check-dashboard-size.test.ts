import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { countLines, judge } from './check-dashboard-size';

test('a file longer than at the base fails, naming file and both counts', () => {
  const msg = judge(10907, 10906);
  expect(msg).toContain('web/src/lib/page/Dashboard.svelte');
  expect(msg).toContain('10906');
  expect(msg).toContain('10907');
});

test('a file no longer than at the base passes', () => {
  expect(judge(10906, 10906)).toBeNull();
  expect(judge(10800, 10906)).toBeNull();
});

test('counts lines the way wc -l does', () => {
  expect(countLines('a\nb\n')).toBe(2);
  expect(countLines('a\nb')).toBe(1);
  expect(countLines('')).toBe(0);
});

// The command itself, run against throwaway repositories
// (DASHBOARD_SIZE_ROOT).
const SCRIPT = path.join(import.meta.dir, 'check-dashboard-size.ts');

// A git hook exports GIT_DIR and friends, which would point these at the
// real repository, and CI sets the base branch of the pull request under test.
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) => !k.startsWith('GIT_') && k !== 'DASHBOARD_SIZE_BASE_REF',
  ),
);

function git(dir: string, ...args: string[]) {
  const p = Bun.spawnSync(
    [
      'git',
      '-C',
      dir,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.hooksPath=/dev/null',
      ...args,
    ],
    { env },
  );
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
}

function write(dir: string, lines: number) {
  writeFileSync(
    path.join(dir, 'web/src/lib/page/Dashboard.svelte'),
    '<p></p>\n'.repeat(lines),
  );
}

function commit(dir: string, lines: number) {
  write(dir, lines);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', `${lines}`);
}

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// A repository whose origin/main has the file at `lines`, on a branch off it.
function repo(lines: number): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'dashboard-size-'));
  dirs.push(dir);
  mkdirSync(path.join(dir, 'web/src/lib/page'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  commit(dir, lines);
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(dir, 'switch', '-q', '-c', 'topic');
  return dir;
}

// main moves on without the branch.
function advanceMain(dir: string, lines: number) {
  git(dir, 'switch', '-q', 'main');
  commit(dir, lines);
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(dir, 'switch', '-q', 'topic');
}

function run(dir: string, baseRef = '') {
  const p = Bun.spawnSync(['bun', SCRIPT], {
    env: {
      ...env,
      DASHBOARD_SIZE_ROOT: dir,
      DASHBOARD_SIZE_BASE_REF: baseRef,
    },
  });
  return {
    code: p.exitCode,
    out: `${p.stdout.toString()}${p.stderr.toString()}`,
  };
}

test('cli: a branch that grew the file exits 1 and names the counts', () => {
  const d = repo(10);
  commit(d, 12);
  const r = run(d);
  expect(r.code).toBe(1);
  expect(r.out).toContain('12 lines');
  expect(r.out).toContain('10');
});

test('cli: uncommitted growth fails too', () => {
  const d = repo(10);
  write(d, 11);
  expect(run(d).code).toBe(1);
});

test('cli: a branch that kept or shrank the file passes, with nothing to record', () => {
  const d = repo(10);
  commit(d, 10);
  expect(run(d).code).toBe(0);
  commit(d, 8);
  expect(run(d).code).toBe(0);
});

test('cli: main shrinking the file does not fail a branch that left it alone', () => {
  const d = repo(10);
  commit(d, 10);
  advanceMain(d, 6);
  expect(run(d).code).toBe(0);
});

test('cli: after merging a shrunk main, the branch is held to the new size', () => {
  const d = repo(10);
  git(d, 'commit', '-q', '--allow-empty', '-m', 'work');
  advanceMain(d, 6);
  git(d, 'merge', '-q', '--no-edit', 'main');
  expect(run(d).code).toBe(0);
  commit(d, 8);
  expect(run(d).code).toBe(1);
});

test('cli: a stacked branch is held to its own base, not to main', () => {
  const d = repo(100);
  commit(d, 50);
  git(d, 'update-ref', 'refs/remotes/origin/parent', 'HEAD');
  git(d, 'switch', '-q', '-c', 'child');
  commit(d, 90);
  const r = run(d, 'parent');
  expect(r.code).toBe(1);
  expect(r.out).toContain('90 lines');
  expect(r.out).toContain('50');
  commit(d, 40);
  expect(run(d, 'parent').code).toBe(0);
});

test('cli: a base branch that is not there says what to fetch', () => {
  const r = run(repo(10), 'gone');
  expect(r.code).toBe(1);
  expect(r.out).toContain('git fetch origin gone');
});

test('cli: on main itself the last commit is held to its parent', () => {
  const d = repo(10);
  git(d, 'switch', '-q', 'main');
  commit(d, 12);
  git(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  expect(run(d).code).toBe(1);
});

test('cli: no origin/main to compare with exits 1 and says what to fetch', () => {
  const d = repo(10);
  git(d, 'update-ref', '-d', 'refs/remotes/origin/main');
  const r = run(d);
  expect(r.code).toBe(1);
  expect(r.out).toContain('git fetch origin main');
});

test('cli: a base from before the file moved is measured at its old path', () => {
  const d = repo(10);
  git(d, 'rm', '-q', 'web/src/lib/page/Dashboard.svelte');
  mkdirSync(path.join(d, 'web/src/lib'), { recursive: true });
  writeFileSync(
    path.join(d, 'web/src/lib/Dashboard.svelte'),
    '<p></p>\n'.repeat(10),
  );
  git(d, 'add', '-A');
  git(d, 'commit', '-q', '-m', 'old path');
  git(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(d, 'rm', '-q', 'web/src/lib/Dashboard.svelte');
  mkdirSync(path.join(d, 'web/src/lib/page'), { recursive: true });
  write(d, 10);
  expect(run(d).code).toBe(0);
  write(d, 11);
  expect(run(d).code).toBe(1);
});
