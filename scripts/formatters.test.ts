/// <reference types="bun" />
// Which tool formats which file type: Biome for everything it can read,
// Prettier only for .svelte, which Biome's experimental Svelte support doesn't
// cover. Two formatters over one file type means two configs that can
// disagree, so this pins the split in each place it is written down.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dir, '..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');

type Job = { name?: string; glob?: string | string[]; run?: string };
const lefthook = Bun.YAML.parse(read('lefthook.yml')) as {
  'pre-commit': { jobs: Job[] };
  'pre-push': { jobs: (Job & { group?: { jobs: Job[] } })[] };
};
const prePush = lefthook['pre-push'].jobs.flatMap((j) =>
  j.group ? j.group.jobs : [j],
);
const named = (jobs: Job[], name: string) => {
  const job = jobs.find((j) => j.name === name);
  if (!job) throw new Error(`no ${name} job`);
  return job;
};
const globs = (job: Job) => [job.glob ?? []].flat();
const formatCheck = (
  JSON.parse(read('package.json')) as { scripts: Record<string, string> }
).scripts['format:check'];
const biomeConfig = JSON.parse(read('biome.json')) as {
  files: { includes: string[] };
  markdown?: { parser?: { frontmatter?: boolean } };
};

test('Prettier checks .svelte files and nothing else', () => {
  const prettier = formatCheck.split('&&')[1]?.trim();
  expect(prettier).toBe('prettier --check "**/*.svelte"');
});

test('format:check runs Biome over the whole tree, Markdown and YAML included', () => {
  expect(formatCheck.split('&&')[0].trim()).toBe('biome format .');
});

// Config can claim a file type and still skip it, so format a bad sample
// through the real biome.json.
test.each([
  ['x.md', '* a\n* b\n', '- a\n- b\n'],
  ['x.yml', 'a:   1\nb: [1,   2]\n', 'a: 1\nb: [1, 2]\n'],
  ['x.yaml', 'a:\n    - 1\n', 'a:\n  - 1\n'],
])('Biome reformats %s', (file, input, want) => {
  const out = Bun.spawnSync(
    ['bunx', 'biome', 'format', `--stdin-file-path=${file}`],
    { cwd: root, stdin: new TextEncoder().encode(input) },
  );
  expect(out.stdout.toString()).toBe(want);
});

test('the Prettier pre-commit hook runs on .svelte files only', () => {
  const commit = named(lefthook['pre-commit'].jobs, 'prettier');
  expect(globs(commit)).toEqual(['*.svelte']);
  expect(commit.run).toContain('--write');
});

test('the format pre-push job covers every file either formatter reads', () => {
  const push = globs(named(prePush, 'format')).map((g) => new Bun.Glob(g));
  for (const f of [
    'a.svelte',
    'web/a.svelte',
    'x.md',
    'docs/x.md',
    'a.yml',
    '.github/ci.yaml',
    'biome.json',
  ])
    expect({ f, hit: push.some((g) => g.match(f)) }).toEqual({ f, hit: true });
  expect(named(prePush, 'format').run).toBe('bun run format:check');
});

test('the Biome pre-commit hook covers Markdown and YAML', () => {
  const commit = globs(named(lefthook['pre-commit'].jobs, 'biome')).join(',');
  for (const ext of ['md', 'yml', 'yaml']) expect(commit).toContain(ext);
});

test('Biome formats before markdownlint judges, at commit', () => {
  const names = lefthook['pre-commit'].jobs.map((j) => j.name);
  expect(names.indexOf('biome')).toBeLessThan(names.indexOf('markdownlint'));
  expect(names.indexOf('prettier')).toBeLessThan(names.indexOf('markdownlint'));
});

test('Biome formats Markdown, frontmatter included', () => {
  expect(biomeConfig.files.includes).not.toContain('!**/*.md');
  expect(biomeConfig.markdown?.parser?.frontmatter).toBe(true);
});

test('Biome leaves the generated OpenSpec docs alone, as Prettier did', () => {
  expect(biomeConfig.files.includes).toContain('!.claude');
});

test('Prettier loads only the Svelte plugin and has no Markdown override', () => {
  const rc = JSON.parse(read('.prettierrc.json')) as {
    plugins: string[];
    overrides: { files: string }[];
  };
  expect(rc.plugins).toEqual(['prettier-plugin-svelte']);
  expect(rc.overrides.map((o) => o.files)).toEqual(['*.svelte']);
});

test('CONTRIBUTING.md says which tool formats which file type', () => {
  const doc = read('CONTRIBUTING.md');
  expect(doc).toMatch(/Biome[^.]*Markdown[^.]*YAML/s);
  expect(doc).toMatch(/Prettier[^.]*`?\.svelte`?/s);
});
