import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EXCEPTIONS, findForgeNames, scanFiles } from './check-forge-names';

const linesOf = (file: string, text: string) =>
  findForgeNames(file, text).map((hit) => hit.line);

test('finds a name in code, strings and markup, with its line', () => {
  expect(
    findForgeNames(
      'web/src/lib/a.ts',
      "const a = 1;\nif (f === 'github') x();",
    ),
  ).toEqual([{ line: 2, text: "if (f === 'github') x();" }]);
  expect(linesOf('web/src/lib/a.ts', 'const forgejoAdvisories = 1;')).toEqual([
    1,
  ]);
  expect(
    linesOf('web/src/lib/a.ts', 'const gitea = 1;\nconst GH = 2;'),
  ).toEqual([1, 2]);
  expect(linesOf('web/src/lib/a.svelte', '<p>Forgejo</p>')).toEqual([1]);
  expect(linesOf('web/src/style.css', ':root { --fj: red; }\n.gh {}')).toEqual([
    1, 2,
  ]);
  expect(linesOf('web/src/lib/a.ts', 'const FJX = 1; const HIGH = 2;')).toEqual(
    [],
  );
});

test('does not read comments', () => {
  const ts = [
    '// GitHub',
    '/* Forgejo',
    '   and GH */',
    '/** A {@link GitHub} note. */',
    'const a = 1; // gitea',
    'const b = [1 /* FJ */];',
  ].join('\n');
  expect(linesOf('web/src/lib/a.ts', ts)).toEqual([]);
  const svelte = [
    '<!-- GitHub',
    '     Forgejo -->',
    '<script lang="ts">',
    '  // gitea',
    '  const a = 1; /* GH */',
    '</script>',
    '<p>{a /* FJ */}</p>',
    '<style>',
    '  /* .gh */',
    '  p { color: red; }',
    '</style>',
  ].join('\n');
  expect(linesOf('web/src/lib/a.svelte', svelte)).toEqual([]);
});

test('a comment marker inside a string or a regex hides nothing', () => {
  expect(
    linesOf('web/src/lib/a.ts', "const u = '//x'; const f = 'github';"),
  ).toEqual([1]);
  expect(
    linesOf('web/src/lib/a.ts', "const r = /\\/*/; const f = 'github';"),
  ).toEqual([1]);
  expect(
    linesOf(
      'web/src/lib/a.ts',
      ['const t = `$', '{a}/*`; const gh = 1;'].join(''),
    ),
  ).toEqual([1]);
  expect(
    linesOf('web/src/lib/a.svelte', '<a href="//x">y</a> <b>GitHub</b>'),
  ).toEqual([1]);
});

test('a comment marker in a Svelte or CSS string hides nothing', () => {
  const branch = "{#if forge === 'github'}a{/if}";
  for (const text of [
    "<input accept={'image/*'} disabled={forge === 'github'} title={'*/*'} />",
    "<p>{pick('image/*', forge === 'github', '*/*')}</p>",
    `<p title="<!--">x</p>\n${branch}\n<!-- c -->`,
    `{'<!--'}\n${branch}\n<!-- c -->`,
    "<p title='<style>'>x</p>\n<a href='/*'>{forge === 'github'}</a>\n<style>\n a {} /* */\n</style>",
    "<style>\n a::after { content: '/*'; }\n .gh {}\n /* */\n</style>",
  ]) {
    expect(linesOf('web/src/lib/a.svelte', text).length).toBe(1);
  }
  for (const css of [
    "a::after { content: '/*'; }\n.gh {}\n/* x */",
    'a { background: url(x/*y) }\n.fj {}\n/**/',
  ]) {
    expect(linesOf('web/src/style.css', css)).toEqual([2]);
  }
});

test('a comment anywhere in markup or app.html is not read', () => {
  for (const text of [
    '<p>{\n// GitHub\na}</p>',
    '<div\n // GitHub\n /* Forgejo */\n></div>',
    '<p>{fn({a:1} /* GitHub */)}</p>',
    '{#if a}<p><!-- GitHub --></p>{/if}',
  ]) {
    expect(linesOf('web/src/lib/a.svelte', text)).toEqual([]);
  }
  const html =
    '<head>\n<script>\n// GitHub\n</script>\n<style>\n/* .gh */\n</style>\n</head>';
  expect(linesOf('web/src/app.html', html)).toEqual([]);
  expect(
    linesOf('web/src/app.html', "<script>\nf('github');\n</script>"),
  ).toEqual([2]);
});

test('data files and every script extension are read', () => {
  for (const file of ['a.json', 'a.mjs', 'a.cjs', 'a.tsx', 'a.jsx']) {
    const root = mkdtempSync(path.join(tmpdir(), 'forge-names-'));
    mkdirSync(path.join(root, 'web/src'), { recursive: true });
    writeFileSync(path.join(root, 'web/src', file), '"github"\n');
    expect(scanFiles(root).length).toBe(1);
    rmSync(root, { recursive: true });
  }
});

test('the exceptions are paths or patterns, each with its reason', () => {
  for (const e of EXCEPTIONS) {
    expect(e.why.length).toBeGreaterThan(0);
    expect(Boolean(e.file) || Boolean(e.allow)).toBe(true);
  }
  const names = "const a = 'github';";
  for (const file of [
    'web/src/lib/features/connections/x.ts',
    'web/src/routes/setup/+page.svelte',
    'web/src/lib/setup-gate.ts',
    'web/src/routes/(app)/privacy/+page.svelte',
    'web/src/lib/data/forges.test.ts',
    'web/src/lib/a.component.ts',
    'web/src/lib/Foo.stories.svelte',
    'web/src/lib/data/forge-labels-fixture.ts',
    'web/src/lib/data/api-schema.d.ts',
  ]) {
    expect(linesOf(file, names)).toEqual([]);
  }
  expect(linesOf('web/src/lib/wait-chip.ts', names)).toEqual([1]);
  // The page's own code no longer names a forge: that moved into the section.
  expect(linesOf('web/src/routes/(app)/settings/+page.svelte', names)).toEqual([
    1,
  ]);
});

test("the project's own links pass, and no other link does", () => {
  const own = "const u = 'https://github.com/alrayyes/forge-dashboard/blob';";
  expect(linesOf('web/src/lib/a.ts', own)).toEqual([]);
  expect(linesOf('web/src/lib/a.ts', "'https://github.com/other/x'")).toEqual([
    1,
  ]);
  expect(linesOf('web/src/lib/a.ts', `${own} f === 'github';`)).toEqual([1]);
});

test('a line exception covers its pattern only, in its file only', () => {
  const file = 'web/src/lib/data/settings-groups.ts';
  expect(linesOf(file, "'github-token': 'connections',")).toEqual([]);
  expect(linesOf(file, "if (f === 'github') x();")).toEqual([1]);
  expect(linesOf('web/src/lib/a.ts', "'github-token': 'x',")).toEqual([1]);
});

// The CLI takes its root from where the script sits, so run a copy of it.
function cli(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'forge-names-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  mkdirSync(path.join(root, 'scripts'), { recursive: true });
  for (const modules of ['node_modules', 'web/node_modules']) {
    mkdirSync(path.dirname(path.join(root, modules)), { recursive: true });
    symlinkSync(
      path.join(import.meta.dir, '..', modules),
      path.join(root, modules),
    );
  }
  copyFileSync(
    path.join(import.meta.dir, 'check-forge-names.ts'),
    path.join(root, 'scripts/check-forge-names.ts'),
  );
  const run = spawnSync(
    'bun',
    [path.join(root, 'scripts/check-forge-names.ts')],
    { encoding: 'utf8' },
  );
  rmSync(root, { recursive: true });
  return run;
}

test('the command passes a clean tree, comments and all', () => {
  expect(cli({ 'web/src/lib/a.ts': '// GitHub\n' }).status).toBe(0);
});

test('the command fails on a branch on a forge name, naming the line', () => {
  const run = cli({
    'web/src/lib/deep/a.ts': "\nif (forge === 'github') x();\n",
  });
  expect(run.status).toBe(1);
  expect(run.stderr).toContain(
    "web/src/lib/deep/a.ts:2: if (forge === 'github') x();",
  );
});
