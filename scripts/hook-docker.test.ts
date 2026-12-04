/// <reference types="bun" />
import { afterEach, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The pre-push hooks run containers side by side. scripts/hook-docker.sh is
// where each one gets its CPU limit; these pin what it passes to docker, and
// that nothing a hook runs goes around it.
const root = path.join(import.meta.dir, '..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// Runs a repository script with a fake docker on PATH that records each call.
// CI and HOOK_CPUS are dropped, so the result doesn't depend on where this runs,
// and so is anything a git hook exported.
function run(
  script: string,
  args: string[],
  env: Record<string, string> = {},
  fake: { ncpu?: string; resourceFlag?: boolean } = {},
) {
  const dir = mkdtempSync(path.join(tmpdir(), 'hook-docker-'));
  dirs.push(dir);
  const help = (fake.resourceFlag ?? true) ? '      --resource list' : '';
  writeFileSync(
    path.join(dir, 'docker'),
    `#!/usr/bin/env bash
if [ "$1" = info ]; then echo "${fake.ncpu ?? '16'}"; exit 0; fi
if [ "$*" = "build --help" ]; then echo "${help}"; exit 0; fi
if [ "$1" = run ] || [ "$1" = build ]; then printf '%s\\n' "$*" >> "${dir}/calls"; fi
`,
  );
  chmodSync(path.join(dir, 'docker'), 0o755);
  const base = Object.fromEntries(
    Object.entries(process.env).filter(
      (e): e is [string, string] =>
        e[1] !== undefined &&
        !e[0].startsWith('GIT_') &&
        e[0] !== 'CI' &&
        e[0] !== 'HOOK_CPUS',
    ),
  );
  const r = spawnSync(path.join(root, script), args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...base, HOME: dir, PATH: `${dir}:${base.PATH}`, ...env },
  });
  const log = path.join(dir, 'calls');
  const calls = existsSync(log)
    ? readFileSync(log, 'utf8').split('\n').filter(Boolean)
    : [];
  return { status: r.status, out: r.stdout + r.stderr, calls };
}

const wrapper = 'scripts/hook-docker.sh';
const runArgs = ['run', '--rm', 'image', 'cmd'];

test('a container gets four CPUs by default, and Go the same parallelism', () => {
  const r = run(wrapper, runArgs);
  expect(r.status).toBe(0);
  expect(r.calls).toEqual(['run --cpus 4 -e GOMAXPROCS=4 --rm image cmd']);
});

test('the default never asks for more CPUs than the daemon has', () => {
  const r = run(wrapper, runArgs, {}, { ncpu: '2' });
  expect(r.calls).toEqual(['run --cpus 2 -e GOMAXPROCS=2 --rm image cmd']);
});

test('HOOK_CPUS changes the limit', () => {
  const r = run(wrapper, runArgs, { HOOK_CPUS: '7' });
  expect(r.calls).toEqual(['run --cpus 7 -e GOMAXPROCS=7 --rm image cmd']);
});

// Docker refuses `run --cpus` above its host's count but takes any build quota,
// so both are cut to what it has.
for (const asked of ['64', '99999999999999999999']) {
  test(`HOOK_CPUS=${asked} is cut to what Docker has, for run and build`, () => {
    const started = run(wrapper, runArgs, { HOOK_CPUS: asked });
    expect(started.out).toBe('');
    expect(started.calls).toEqual([
      'run --cpus 16 -e GOMAXPROCS=16 --rm image cmd',
    ]);
    const built = run(wrapper, ['build', '.'], { HOOK_CPUS: asked });
    expect(built.out).toBe('');
    expect(built.calls).toEqual([
      'build --resource cpu-period=100000 --resource cpu-quota=1600000 --build-arg GOMAXPROCS=16 .',
    ]);
  });
}

test('a huge HOOK_CPUS is still a number when Docker gives no count', () => {
  const r = run(
    wrapper,
    runArgs,
    { HOOK_CPUS: '99999999999999999999' },
    { ncpu: '' },
  );
  expect(r.out).toBe('');
  expect(r.calls).toEqual([
    'run --cpus 9999 -e GOMAXPROCS=9999 --rm image cmd',
  ]);
});

test('HOOK_CPUS=0 removes the limit', () => {
  const r = run(wrapper, runArgs, { HOOK_CPUS: '0' });
  expect(r.calls).toEqual(['run --rm image cmd']);
});

test('on CI there is no limit unless HOOK_CPUS is set', () => {
  expect(run(wrapper, runArgs, { CI: 'true' }).calls).toEqual([
    'run --rm image cmd',
  ]);
  expect(run(wrapper, ['build', '.'], { CI: 'true' }).calls).toEqual([
    'build .',
  ]);
  expect(run(wrapper, runArgs, { CI: 'true', HOOK_CPUS: '2' }).calls).toEqual([
    'run --cpus 2 -e GOMAXPROCS=2 --rm image cmd',
  ]);
});

test('CI=false counts as not on CI', () => {
  const r = run(wrapper, runArgs, { CI: 'false' });
  expect(r.calls).toEqual(['run --cpus 4 -e GOMAXPROCS=4 --rm image cmd']);
});

for (const bad of ['1.5', '-1', 'all', '08']) {
  test(`HOOK_CPUS=${bad} is refused before a container starts`, () => {
    const r = run(wrapper, runArgs, { HOOK_CPUS: bad });
    expect(r.status).not.toBe(0);
    expect(r.out).toContain('HOOK_CPUS');
    expect(r.calls).toEqual([]);
  });
}

test('an image build limits each build container and its Go parallelism', () => {
  const r = run(wrapper, ['build', '-t', 'x', '.'], { HOOK_CPUS: '3' });
  expect(r.calls).toEqual([
    'build --resource cpu-period=100000 --resource cpu-quota=300000 --build-arg GOMAXPROCS=3 -t x .',
  ]);
});

test('a docker that cannot limit a build says what to do, and builds nothing', () => {
  const r = run(wrapper, ['build', '.'], {}, { resourceFlag: false });
  expect(r.status).not.toBe(0);
  expect(r.out).toContain('HOOK_CPUS=0');
  expect(r.calls).toEqual([]);
});

test('the Dockerfile hands the build argument to the Go build', () => {
  const stage = read('Dockerfile').split(/^FROM /m);
  const build = stage.find((s) => /go build/.test(s));
  expect(build).toMatch(/^ARG GOMAXPROCS$[\s\S]*^RUN .*go build/m);
});

// Each script a hook runs a container through, run for real against the fake.
for (const [script, args] of [
  ['scripts/go-docker.sh', ['go', 'version']],
  ['scripts/golangci-lint-docker.sh', ['golangci-lint', 'run']],
  ['scripts/goreleaser-docker.sh', ['check']],
  ['scripts/vale.sh', ['README.md']],
  ['scripts/lint-mechanics.sh', ['README.md']],
  ['scripts/gitleaks-hook.sh', ['image']],
] as const) {
  test(`${script} starts its container with the limit`, () => {
    const r = run(script, [...args], { HOOK_CPUS: '3' });
    expect(r.calls.length).toBeGreaterThan(0);
    for (const call of r.calls)
      expect(call).toStartWith('run --cpus 3 -e GOMAXPROCS=3 ');
  });
}

// A container started by `docker` itself rather than through the wrapper.
type Language = 'sh' | 'ts';
const languageOf = (name: string): Language =>
  /\.(ts|js)$/.test(name) ? 'ts' : 'sh';

// Comments aren't code. The two languages mark them differently, and `/*` in a
// shell script is a glob. A quote is taken to end with its line (a template
// literal aside), so a stray apostrophe can't swallow the rest of a file.
function withoutComments(source: string, language: Language): string {
  let out = '';
  let quote = '';
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const two = source.slice(i, i + 2);
    if (c === '\\' && quote !== "'") {
      out += two;
      i++;
      continue;
    }
    if (quote) {
      if (c === quote || (c === '\n' && quote !== '`')) quote = '';
    } else if (c === '"' || c === "'" || (c === '`' && language === 'ts')) {
      quote = c;
    } else if (language === 'ts' && two === '/*') {
      const end = source.indexOf('*/', i + 2);
      i = end < 0 ? source.length : end + 1;
      continue;
    } else if (
      language === 'ts'
        ? two === '//'
        : c === '#' && /^$|[\s;&|(]/.test(source[i - 1] ?? '')
    ) {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end - 1;
      continue;
    }
    out += c;
  }
  return out;
}

// `docker`'s own flags may come before the verb, with or without a value.
const value = String.raw`(?:"[^"]*"|'[^']*'|[^-\s"']\S*)`;
const flags = String.raw`(?:\s+-[^\s=]+(?:(?:=|\s+)${value})?)*`;
const shellStart = new RegExp(
  String.raw`(?<![\w-])docker(?:-compose)?${flags}(?:\s+(?:buildx|builder|compose|container|image)${flags})?\s+(?:run|build|create|up|bake)(?![\w-])`,
);
// The same from TypeScript, where the arguments are an array of strings.
const spawnStart =
  /['"]docker(?:-compose)?['"]\s*,\s*\[\s*(?:['"]-[^'"]*['"]\s*,\s*(?:['"][^-'"][^'"]*['"]\s*,\s*)?)*['"](?:run|build|buildx|compose|create|up)['"]/g;

function unlimited(source: string, language: Language = 'sh'): string[] {
  const code = withoutComments(source, language).replace(/\\\n\s*/g, ' ');
  return [
    ...code.split('\n').filter((line) => shellStart.test(line)),
    ...(code.match(spawnStart) ?? []),
  ];
}

type Repo = {
  read: (p: string) => string;
  exists: (p: string) => boolean;
  packages: Record<string, string>[];
};

// The files a source names: anything under scripts/, a path beside itself
// (`./x.sh`, `"$(dirname "$0")/x.sh"`) and a TypeScript import of a neighbour.
function namedFiles(name: string, code: string): string[] {
  const dir = name.includes('/') ? path.posix.dirname(name) : '.';
  const beside = [
    ...code.matchAll(
      /(?:\$\([^\n]*?\)|\$\{[^}\n]*\}|\$\w+|(?<![\w.])\.)["']?\/((?:[\w.-]+\/)*[\w.-]+\.(?:sh|ts|js))\b/g,
    ),
  ].map((m) => m[1]);
  const imported = [...code.matchAll(/from '(\.\.?\/[\w./-]+)'/g)].map(
    (m) => `${m[1]}.ts`,
  );
  return [
    ...[...code.matchAll(/\bscripts\/[\w.-]+\.(?:sh|ts|js)\b/g)].map(
      (m) => m[0],
    ),
    ...beside,
    ...[...beside, ...imported].map((f) => path.posix.join(dir, f)),
  ].map((f) => path.posix.normalize(f));
}

// Everything a git hook runs: each command in the hook config and each script
// file it names, the package scripts those call, and the files they reach.
function hookSources(
  config: Record<string, unknown>,
  repo: Repo,
): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (name: string, source: string) => {
    if (out.has(name)) return;
    out.set(name, source);
    const code = withoutComments(source, languageOf(name));
    for (const m of code.matchAll(/\bbun run (?:--filter \S+ )?([\w:-]+)/g))
      for (const [i, scripts] of repo.packages.entries())
        if (scripts[m[1]]) visit(`package ${i} ${m[1]}`, scripts[m[1]]);
    for (const f of namedFiles(name, code))
      if (f !== wrapper && repo.exists(f)) visit(f, repo.read(f));
  };

  const sourceDir = (config.source_dir as string | undefined) ?? '.lefthook';
  const scriptFile = (hook: string, file: string) => {
    const p = path.posix.join(sourceDir, hook, file);
    if (!repo.exists(p)) throw new Error(`no such hook script: ${p}`);
    visit(p, repo.read(p));
  };
  const walk = (hook: string, at: string, node: unknown) => {
    if (typeof node !== 'object' || node === null) return;
    for (const [key, child] of Object.entries(node)) {
      const here = `${at}.${key}`;
      if (typeof child === 'string') {
        if (['run', 'files', 'runner'].includes(key)) visit(here, child);
        if (key === 'script') scriptFile(hook, child);
        continue;
      }
      if (key === 'scripts')
        for (const file of Object.keys(child as object)) scriptFile(hook, file);
      walk(hook, here, child);
    }
  };
  for (const [hook, node] of Object.entries(config))
    walk(hook, `lefthook ${hook}`, node);
  return out;
}

test('the check sees a container started without the wrapper', () => {
  for (const line of [
    'docker run --rm image',
    'docker build -t x .',
    'docker buildx build .',
    'docker image build .',
    'docker compose up',
    'docker compose -f x.yml up',
    'docker-compose up',
    'docker-compose -f x.yml run app',
    'docker --context x run image',
    'docker --debug run image',
    'docker -H "$host" --log-level=error build .',
    'docker \\\n  run image',
    'echo "#"; docker run image',
    'test $# -gt 0 && docker run image',
    'ls openspec/*; docker run image',
  ])
    expect({ line, found: unlimited(line).length }).toEqual({ line, found: 1 });
  for (const line of [
    'scripts/hook-docker.sh run --rm image',
    '"$(dirname "$0")/hook-docker.sh" run image',
    'docker pull image',
    'docker --context x pull image',
    'docker image inspect image',
    '# docker run image',
    'true # docker run image',
    'true; # then docker build .',
  ])
    expect({ line, found: unlimited(line).length }).toEqual({ line, found: 0 });
});

test('the check reads TypeScript comments as comments', () => {
  for (const code of [
    "spawn('docker', ['run', 'image'])",
    "spawn('docker', [\n  '--context', 'x',\n  'run',\n])",
    "spawn('docker-compose', ['up'])",
    "const url = 'http://x'; exec(`docker run image`)",
  ])
    expect({ code, found: unlimited(code, 'ts').length }).toEqual({
      code,
      found: 1,
    });
  for (const code of [
    '// docker run image',
    'go(); // docker run image',
    '/* docker run image */',
    '/*\n  docker run image\n*/',
    "spawn('docker', ['pull', 'image'])",
  ])
    expect({ code, found: unlimited(code, 'ts').length }).toEqual({
      code,
      found: 0,
    });
});

// A made-up repository, for the ways of reaching a file that this one doesn't
// use today.
function fake(files: Record<string, string>, scripts = {}): Repo {
  return {
    read: (p) => files[p],
    exists: (p) => p in files,
    packages: [scripts],
  };
}

test('the check follows commands, script files and sibling calls', () => {
  const repo = fake(
    {
      'scripts/a.sh': '"$(dirname "$0")/sibling.sh"',
      'scripts/sibling.sh': '"$(dirname "${BASH_SOURCE[0]}")"/second.sh',
      'scripts/second.sh': 'cd "$here"\n./third.sh',
      'scripts/third.sh': '"$here/fourth.sh"',
      'scripts/fourth.sh': 'docker run image',
      '.lefthook/pre-push/b.sh': 'docker run image',
      '.lefthook/pre-commit/c.sh': 'docker run image',
      'scripts/d.ts': "import { e } from './e';",
      'scripts/e.ts': 'export const e = 1;',
    },
    { d: 'bun scripts/d.ts' },
  );
  const reached = hookSources(
    {
      output: ['failure'],
      'pre-push': {
        commands: { a: { run: 'scripts/a.sh' } },
        scripts: { 'b.sh': { runner: 'bash' } },
      },
      'pre-commit': {
        jobs: [
          { script: 'c.sh', runner: 'bash' },
          { group: { jobs: [{ run: 'bun run d' }] } },
        ],
      },
    },
    repo,
  );
  expect([...reached.keys()]).toEqual(
    expect.arrayContaining([
      'scripts/a.sh',
      'scripts/sibling.sh',
      'scripts/second.sh',
      'scripts/third.sh',
      'scripts/fourth.sh',
      '.lefthook/pre-push/b.sh',
      '.lefthook/pre-commit/c.sh',
      'scripts/d.ts',
      'scripts/e.ts',
    ]),
  );
});

test('a script job whose file the check cannot find fails it', () => {
  expect(() =>
    hookSources({ 'pre-push': { jobs: [{ script: 'gone.sh' }] } }, fake({})),
  ).toThrow('.lefthook/pre-push/gone.sh');
});

test('no hook starts a container without the limit', () => {
  const sources = hookSources(
    Bun.YAML.parse(read('lefthook.yml')) as Record<string, unknown>,
    {
      read,
      exists: (p) => existsSync(path.join(root, p)),
      packages: ['package.json', 'web/package.json'].map(
        (p) => JSON.parse(read(p)).scripts as Record<string, string>,
      ),
    },
  );
  // The known ones, so a scan that reaches nothing cannot pass.
  for (const f of [
    'scripts/go-docker.sh',
    'scripts/golangci-lint-docker.sh',
    'scripts/goreleaser-docker.sh',
    'scripts/vale.sh',
    'scripts/lint-mechanics.sh',
  ])
    expect([...sources.keys()]).toContain(f);
  for (const [name, source] of sources)
    expect({ name, found: unlimited(source, languageOf(name)) }).toEqual({
      name,
      found: [],
    });
});
