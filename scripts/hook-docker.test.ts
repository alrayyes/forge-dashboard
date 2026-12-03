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
] as const) {
  test(`${script} starts its container with the limit`, () => {
    const r = run(script, [...args], { HOOK_CPUS: '3' });
    expect(r.calls.length).toBeGreaterThan(0);
    for (const call of r.calls)
      expect(call).toStartWith('run --cpus 3 -e GOMAXPROCS=3 ');
  });
}

// A container started by `docker` itself rather than through the wrapper.
// Comments are dropped and continued lines joined first.
function unlimited(source: string): string[] {
  return source
    .replace(/^\s*(#|\/\/).*$/gm, '')
    .replace(/\\\n\s*/g, ' ')
    .split('\n')
    .filter(
      (line) =>
        /\bdocker\s+((buildx|compose|container)\s+)?(run|build|create|up|bake)\b/.test(
          line,
        ) ||
        /['"]docker['"]\s*,\s*\[\s*['"](run|build|buildx|compose|create)['"]/.test(
          line,
        ),
    );
}

type Job = { run?: string; jobs?: Job[]; group?: { jobs: Job[] } };
const flatten = (jobs: Job[]): Job[] =>
  jobs.flatMap((j) => (j.group ? flatten(j.group.jobs) : [j]));

// Everything a git hook runs: each job's command, the package scripts it names
// and the files under scripts/ those reach.
function hookSources(): Map<string, string> {
  const hooks = Bun.YAML.parse(read('lefthook.yml')) as Record<
    string,
    { jobs?: Job[] }
  >;
  const packages = ['package.json', 'web/package.json'].map(
    (p) => JSON.parse(read(p)).scripts as Record<string, string>,
  );
  const out = new Map<string, string>();
  const visit = (name: string, source: string) => {
    if (out.has(name)) return;
    out.set(name, source);
    const code = source.replace(/^\s*(#|\/\/|\*).*$/gm, '');
    for (const m of code.matchAll(/\bbun run (?:--filter \S+ )?([\w:-]+)/g))
      for (const [i, scripts] of packages.entries())
        if (scripts[m[1]]) visit(`package ${i} ${m[1]}`, scripts[m[1]]);
    for (const m of code.matchAll(/\bscripts\/[\w.-]+\.(?:sh|ts|js)\b/g))
      if (m[0] !== wrapper && existsSync(path.join(root, m[0])))
        visit(m[0], read(m[0]));
  };
  for (const [hook, config] of Object.entries(hooks))
    for (const [i, job] of flatten(config?.jobs ?? []).entries())
      if (job.run) visit(`lefthook ${hook} ${i}`, job.run);
  return out;
}

test('the check sees a container started without the wrapper', () => {
  for (const line of [
    'docker run --rm image',
    'docker build -t x .',
    'docker buildx build .',
    'docker compose up',
    'docker \\\n  run image',
    "spawn('docker', ['run', 'image'])",
  ])
    expect({ line, found: unlimited(line).length }).toEqual({ line, found: 1 });
  for (const line of [
    'scripts/hook-docker.sh run --rm image',
    'docker pull image',
    'docker image inspect image',
    '# docker run image',
  ])
    expect({ line, found: unlimited(line).length }).toEqual({ line, found: 0 });
});

test('no hook starts a container without the limit', () => {
  const sources = hookSources();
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
    expect({ name, found: unlimited(source) }).toEqual({ name, found: [] });
});
