/// <reference types="bun" />
import { afterAll, expect, test } from 'bun:test';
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

const root = path.join(import.meta.dir, '..');
const lefthook = path.join(root, 'node_modules/.bin/lefthook');
const config = Bun.YAML.parse(
  readFileSync(path.join(root, 'lefthook.yml'), 'utf8'),
) as { rc?: string };

// Real pushes to a bare repo beside the clone, through the hook lefthook
// installs with this repo's `rc`. Without the variables of a hook or an
// outer push that runs these tests, which would point git elsewhere.
const env = {
  ...Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^(GIT_|LEFTHOOK)/.test(k)),
  ),
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@example.com',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@example.com',
  // The hook would otherwise take whatever lefthook is on the PATH.
  LEFTHOOK_BIN: lefthook,
};

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function run(cwd: string, ...cmd: string[]) {
  return runWith(env, cwd, ...cmd);
}

function runWith(vars: typeof env, cwd: string, ...cmd: string[]) {
  const p = Bun.spawnSync(cmd, { cwd, env: vars });
  return { code: p.exitCode, out: `${p.stdout}${p.stderr}` };
}

function git(cwd: string, ...args: string[]) {
  const r = run(cwd, 'git', ...args);
  if (r.code !== 0) throw new Error(`git ${args.join(' ')}: ${r.out}`);
}

// A clone whose remote holds main and doomed, with one job that prints what
// git handed the hook.
function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'lefthook-rc-'));
  dirs.push(dir);
  const clone = path.join(dir, 'clone');
  git(dir, 'init', '-q', '--bare', 'remote.git');
  git(dir, 'init', '-q', '-b', 'main', 'clone');
  git(clone, 'remote', 'add', 'origin', '../remote.git');
  if (config.rc) {
    mkdirSync(path.join(clone, path.dirname(config.rc)), { recursive: true });
    copyFileSync(path.join(root, config.rc), path.join(clone, config.rc));
  }
  writeFileSync(
    path.join(clone, 'lefthook.yml'),
    `${config.rc ? `rc: ${config.rc}\n` : ''}pre-push:
  jobs:
    - name: check
      run: echo CHECKED; cat
      use_stdin: true
`,
  );
  git(clone, 'add', '-A');
  git(clone, 'commit', '-qm', 'init');
  git(clone, 'push', '-q', 'origin', 'main', 'main:doomed');
  const installed = run(clone, lefthook, 'install');
  if (installed.code !== 0) throw new Error(installed.out);
  return clone;
}

test('a push that only deletes runs no check', () => {
  const r = run(repo(), 'git', 'push', 'origin', '--delete', 'doomed');
  expect(r.out).not.toContain('CHECKED');
  expect(r.code).toBe(0);
});

test('a push that only deletes passes where HEAD has no commit', () => {
  const clone = repo();
  git(clone, 'checkout', '-q', '--orphan', 'unborn');
  const r = run(clone, 'git', 'push', 'origin', '--delete', 'doomed');
  expect(r.out).not.toContain('Not a valid object name');
  expect(r.code).toBe(0);
});

test('a push that updates a branch is checked', () => {
  const clone = repo();
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'next');
  const r = run(clone, 'git', 'push', 'origin', 'main');
  expect(r.out).toContain('CHECKED');
  expect(r.out).toContain('refs/heads/main');
  expect(r.code).toBe(0);
});

test('a push that updates one branch and deletes another is checked', () => {
  const clone = repo();
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'next');
  const r = run(clone, 'git', 'push', 'origin', 'main', ':doomed');
  expect(r.out).toContain('CHECKED');
  // The job still reads every line git gave the hook.
  expect(r.out).toContain('refs/heads/main');
  expect(r.out).toContain('(delete)');
  expect(r.code).toBe(0);
});

// Only grep saying "no other line" may skip: any other failure has to check.
test('an update is checked where grep fails', () => {
  const clone = repo();
  git(clone, 'commit', '-q', '--allow-empty', '-m', 'next');
  const stubs = path.join(clone, '..', 'stubs');
  mkdirSync(stubs);
  writeFileSync(path.join(stubs, 'grep'), '#!/bin/sh\nexit 2\n', {
    mode: 0o755,
  });
  const broken = { ...env, PATH: `${stubs}:${process.env.PATH}` };
  const r = runWith(broken, clone, 'git', 'push', 'origin', 'main');
  expect(r.out).toContain('CHECKED');
  expect(r.code).toBe(0);
});
