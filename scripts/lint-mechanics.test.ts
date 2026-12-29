import { afterEach, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// process.env without anything a git hook exported (GIT_DIR, GIT_INDEX_FILE, ...).
function cleanEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] =>
        e[1] !== undefined && !e[0].startsWith('GIT_'),
    ),
  );
}

const script = path.join(import.meta.dir, 'lint-mechanics.sh');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// A throwaway repository holding a copy of the script, a tracked tree of
// Markdown, and a fake ltex-cli-plus on PATH that records what it was given.
function repo(files: string[], runner: 'ltex' | 'docker' = 'ltex') {
  const dir = mkdtempSync(path.join(tmpdir(), 'mechanics-'));
  dirs.push(dir);
  mkdirSync(path.join(dir, 'scripts'));
  copyFileSync(script, path.join(dir, 'scripts', 'lint-mechanics.sh'));
  copyFileSync(
    path.join(import.meta.dir, 'hook-docker.sh'),
    path.join(dir, 'scripts', 'hook-docker.sh'),
  );
  writeFileSync(path.join(dir, '.ltex.json'), '{}');
  for (const f of files) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), 'Hello.\n');
  }
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  if (runner === 'ltex') {
    const fake = path.join(bin, 'ltex-cli-plus');
    writeFileSync(
      fake,
      `#!/usr/bin/env bash\nprintf '%s\\n' "$@" >> "${dir}/received.txt"\necho call >> "${dir}/calls.txt"\nif [ -n "\${FAKE_LTEX_SAYS:-}" ]; then echo "$FAKE_LTEX_SAYS"; fi\nif [ -n "\${FAKE_LTEX_HANG:-}" ]; then trap 'echo "fake thread dump"' QUIT; while :; do sleep 1; done; fi\nexit "\${FAKE_LTEX_STATUS:-0}"\n`,
    );
    chmodSync(fake, 0o755);
  } else {
    // No ltex-cli-plus on PATH: a fake docker that records each call.
    const fake = path.join(bin, 'docker');
    writeFileSync(
      fake,
      `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${dir}/docker.log"\ncase "$1" in\n  image) exit "\${FAKE_INSPECT_STATUS:-1}" ;;\n  pull) exit "\${FAKE_PULL_STATUS:-0}" ;;\n  run) printf '%s\\n' "$@" > "${dir}/received.txt"; if [ -n "\${FAKE_LTEX_HANG:-}" ]; then while :; do sleep 1; done; fi; exit "\${FAKE_LTEX_STATUS:-0}" ;;\nesac\n`,
    );
    chmodSync(fake, 0o755);
    mkdirSync(path.join(dir, '.github', 'ltex'), { recursive: true });
    copyFileSync(
      path.join(import.meta.dir, '..', '.github', 'ltex', 'Dockerfile'),
      path.join(dir, '.github', 'ltex', 'Dockerfile'),
    );
  }
  const git = (...args: string[]) =>
    spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: cleanEnv() });
  git('init', '-q');
  git('add', '-A');
  return {
    dir,
    run(args: string[], env: Record<string, string> = {}) {
      const r = spawnSync('bash', ['scripts/lint-mechanics.sh', ...args], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...cleanEnv(), PATH: `${bin}:${process.env.PATH}`, ...env },
      });
      let received: string[] | null = null;
      try {
        received = readFileSync(path.join(dir, 'received.txt'), 'utf8')
          .split('\n')
          .filter((l) => l && !l.startsWith('--client-configuration'));
      } catch {
        received = null;
      }
      let docker: string[] | null = null;
      try {
        docker = readFileSync(path.join(dir, 'docker.log'), 'utf8')
          .split('\n')
          .filter(Boolean);
      } catch {
        docker = null;
      }
      let calls = 0;
      try {
        calls = readFileSync(path.join(dir, 'calls.txt'), 'utf8')
          .split('\n')
          .filter(Boolean).length;
      } catch {
        calls = 0;
      }
      return {
        status: r.status,
        out: r.stdout + r.stderr,
        received,
        docker,
        calls,
      };
    },
  };
}

// Git hooks export GIT_DIR and GIT_INDEX_FILE. A child git that inherits them
// acts on the caller's repository, so every child below gets a scrubbed env.
test('building the throwaway repo leaves a repository named by GIT_DIR alone', () => {
  const decoy = mkdtempSync(path.join(tmpdir(), 'decoy-'));
  dirs.push(decoy);
  spawnSync('git', ['init', '-q'], { cwd: decoy, env: cleanEnv() });
  const saved = { dir: process.env.GIT_DIR, index: process.env.GIT_INDEX_FILE };
  process.env.GIT_DIR = path.join(decoy, '.git');
  process.env.GIT_INDEX_FILE = path.join(decoy, '.git', 'index');
  try {
    repo(['README.md', 'docs/a.md']).run([]);
  } finally {
    if (saved.dir === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved.dir;
    if (saved.index === undefined) delete process.env.GIT_INDEX_FILE;
    else process.env.GIT_INDEX_FILE = saved.index;
  }
  const tracked = spawnSync('git', ['ls-files'], {
    cwd: decoy,
    encoding: 'utf8',
    env: cleanEnv(),
  });
  expect(tracked.stdout).toBe('');
});

const tree = ['README.md', 'docs/a.md', 'docs/b.md', 'CHANGELOG.md', 'src.ts'];

test('a bare run checks every tracked Markdown file', () => {
  const r = repo(tree).run([]);
  expect(r.status).toBe(0);
  expect(r.received?.sort()).toEqual(['README.md', 'docs/a.md', 'docs/b.md']);
});

test('a push of Markdown checks only the pushed files', () => {
  const r = repo(tree).run(['docs/a.md', 'src.ts']);
  expect(r.status).toBe(0);
  expect(r.received).toEqual(['docs/a.md']);
});

test('pushed files still go through the usual exclusions', () => {
  const r = repo([
    ...tree,
    'openspec/changes/x/p.md',
    'openspec/specs/s/spec.md',
    '.claude/n.md',
  ]).run([
    'docs/a.md',
    'CHANGELOG.md',
    'openspec/changes/x/p.md',
    'openspec/specs/s/spec.md',
    '.claude/n.md',
  ]);
  expect(r.received).toEqual(['docs/a.md']);
});

test('a push with no prose says so and never starts ltex', () => {
  const r = repo(tree).run(['src.ts', 'CHANGELOG.md']);
  expect(r.status).toBe(0);
  expect(r.received).toBeNull();
  expect(r.out).toContain('No Markdown');
});

test('a pushed file that no longer exists is not handed to ltex', () => {
  const r = repo(tree).run(['docs/a.md', 'docs/deleted.md']);
  expect(r.received).toEqual(['docs/a.md']);
});

for (const trigger of [
  '.ltex.json',
  'scripts/lint-mechanics.sh',
  '.github/ltex/Dockerfile',
]) {
  test(`${trigger} in the push checks the whole tree`, () => {
    const r = repo(tree).run([trigger, 'docs/a.md']);
    expect(r.received?.sort()).toEqual(['README.md', 'docs/a.md', 'docs/b.md']);
  });
}

test('an ltex finding still fails the script', () => {
  const r = repo(tree).run(['docs/a.md'], { FAKE_LTEX_STATUS: '3' });
  expect(r.status).toBe(1);
});

const pin = readFileSync(
  path.join(import.meta.dir, '..', '.github', 'ltex', 'Dockerfile'),
  'utf8',
).match(/ghcr\.io\/alrayyes\/ltex-cli-plus:\S+@sha256:[0-9a-f]{64}/)?.[0];

test('the pin names an image by tag and digest', () => {
  expect(pin).toBeDefined();
});

test('without ltex on PATH it runs the image the Dockerfile pins', () => {
  const r = repo(tree, 'docker').run(['docs/a.md']);
  expect(r.status).toBe(0);
  expect(r.docker?.some((l) => l.startsWith('pull ') && l.includes(pin!))).toBe(
    true,
  );
  const run = r.docker?.find((l) => l.startsWith('run '));
  expect(run).toContain(pin!);
  expect(run).toContain('docs/a.md');
  expect(run).toContain('--entrypoint /usr/local/bin/ltex-cli-plus');
});

test('an image already on the machine is not pulled again', () => {
  const r = repo(tree, 'docker').run(['docs/a.md'], {
    FAKE_INSPECT_STATUS: '0',
  });
  expect(r.status).toBe(0);
  expect(r.docker?.some((l) => l.startsWith('pull '))).toBe(false);
});

test('a pull that fails is named and never read as a prose finding', () => {
  const r = repo(tree, 'docker').run(['docs/a.md'], { FAKE_PULL_STATUS: '1' });
  expect(r.status).toBe(1);
  expect(r.out).toContain('could not pull');
  expect(r.docker?.some((l) => l.startsWith('run '))).toBe(false);
});

test('the script fetches nothing and writes no second version', () => {
  const text = readFileSync(script, 'utf8');
  expect(text).not.toMatch(/curl|wget|VERSION=|releases\/download/);
});

test('a big tree goes to ltex in batches, every file in exactly one (#7873)', () => {
  const many = Array.from({ length: 130 }, (_, i) => `docs/p${i}.md`);
  const r = repo(many).run([]);
  expect(r.status).toBe(0);
  expect(r.calls).toBeGreaterThan(1);
  expect([...(r.received ?? [])].sort()).toEqual([...many].sort());
});

test('a failing batch fails the run even when a later batch passes (#7873)', () => {
  const many = Array.from({ length: 130 }, (_, i) => `docs/p${i}.md`);
  const r = repo(many).run([], { FAKE_LTEX_STATUS: '3' });
  expect(r.status).toBe(1);
  expect(r.out).toContain('ltex found grammar or spelling problems');
});

test('a hung ltex is stopped, with a thread dump and its output in the log', () => {
  const started = Date.now();
  const r = repo(tree).run(['docs/a.md'], {
    LTEX_TIMEOUT: '1',
    FAKE_LTEX_SAYS: 'half a check',
    FAKE_LTEX_HANG: '1',
  });
  expect(r.status).toBe(1);
  expect(r.out).toContain('did not finish within 1s');
  expect(r.out).toContain('fake thread dump');
  expect(r.out).toContain('half a check');
  expect(Date.now() - started).toBeLessThan(20_000);
}, 30_000);

test('a hung run of the image also removes its container', () => {
  const r = repo(tree, 'docker').run(['docs/a.md'], {
    LTEX_TIMEOUT: '1',
    FAKE_LTEX_HANG: '1',
  });
  expect(r.status).toBe(1);
  const name = r.docker
    ?.find((l) => l.startsWith('run '))
    ?.match(/--name (\S+)/)?.[1];
  expect(name).toBeDefined();
  expect(r.docker).toContain(`rm -f ${name}`);
}, 30_000);

test('what ltex found is in the output of a failing run', () => {
  const r = repo(tree).run(['docs/a.md'], {
    FAKE_LTEX_STATUS: '3',
    FAKE_LTEX_SAYS: 'docs/a.md:1: a finding',
  });
  expect(r.out).toContain('docs/a.md:1: a finding');
});

test.each(['soon', '0', '-1'])(
  'LTEX_TIMEOUT=%s is refused before ltex starts',
  (limit) => {
    const r = repo(tree).run(['docs/a.md'], { LTEX_TIMEOUT: limit });
    expect(r.status).toBe(2);
    expect(r.out).toContain('LTEX_TIMEOUT');
    expect(r.calls).toBe(0);
  },
);
