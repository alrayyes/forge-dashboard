/// <reference types="bun" />
// The import rules in scripts/biome/import-layers.grit pass silently when they
// stop working: a parser that drops a kind of import, or a pattern that no longer
// matches, still exits 0. So this runs the real biome.json and the real plugin
// over a throwaway copy of the web app's layout, holding one violation or one
// allowed import per file.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dir, '..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');

const script = (lang: string, body: string) =>
  `<script ${lang}>\n  ${body}\n</script>\n\n<p>probe</p>\n`;

// What the probes import. None of these is itself a violation.
const targets: Record<string, string> = {
  'lib/features/alpha/index.ts':
    'export const alpha = 1;\nexport type Alpha = number;\n',
  'lib/features/alpha/state.svelte.ts': 'export const state = 1;\n',
  'lib/features/alpha/Alpha.svelte': '<p>alpha</p>\n',
  'lib/features/beta/index.ts': 'export const beta = 1;\n',
  'lib/data/api.ts': 'export const api = 1;\nexport type Api = number;\n',
  'lib/ui/part.ts': 'export const part = 1;\nexport type Part = number;\n',
  'lib/unmoved.ts': 'export const unmoved = 1;\n',
  'routes/+layout.ts': 'export const load = 1;\n',
};

const feature = '#lib/features/alpha/index.js';
const inside = '#lib/features/alpha/state.svelte.js';

const forbidden: Record<string, string> = {
  'lib/data/alias-value.ts': `export { alpha } from '${feature}';\n`,
  'lib/data/relative-type.ts': `import type { Alpha } from '../features/alpha/index.js';\nexport type A = Alpha;\n`,
  'lib/data/rune.svelte.ts': `import { state } from '#lib/features/alpha/state.svelte.js';\nexport const s = $state(state);\n`,
  'lib/data/type-query.ts': `export type A = import('${feature}').Alpha;\n`,
  'lib/data/dynamic.ts': `export const load = () => import('${feature}');\n`,
  'lib/data/component.ts': `export { default } from '../features/alpha/Alpha.svelte';\n`,
  'lib/data/route.ts': `export { load } from '../../routes/+layout.js';\n`,
  'lib/data/to-ui.ts': `import type { Part } from '#lib/ui/part.js';\nexport type P = Part;\n`,
  'lib/data/deep/nested.ts': `export { alpha } from '../../features/alpha/index.js';\n`,
  'lib/ui/value.ts': `export { alpha } from '${feature}';\n`,
  'lib/ui/route.ts': `export { load } from '../../routes/+layout.js';\n`,
  'lib/ui/data-value.ts': `import { api } from '#lib/data/api.js';\nexport const a = api;\n`,
  'lib/ui/data-relative.ts': `export { api } from '../data/api.js';\n`,
  'lib/ui/data-dynamic.ts': `export const load = () => import('#lib/data/api.js');\n`,
  // An inline `type` leaves the import itself in the output.
  'lib/ui/data-inline-type.ts': `import { type Api } from '#lib/data/api.js';\nexport type A = Api;\n`,
  'lib/ui/Instance.svelte': script('lang="ts"', `import "${feature}";`),
  'lib/ui/Module.svelte': script(
    'module lang="ts"',
    'export { alpha } from "../features/alpha/index.js";',
  ),
  'lib/ui/TypeOnly.svelte': script(
    'lang="ts"',
    `import type { Alpha } from "${feature}";\n  let { n }: { n: Alpha } = $props();`,
  ),
  'lib/ui/DataValue.svelte': script(
    'lang="ts"',
    'import { api } from "#lib/data/api.js";\n  console.log(api);',
  ),
  // Every extension a module can have is held to the rules.
  'lib/data/ext.mts': `export { alpha } from '${feature}';\n`,
  'lib/data/ext.cts': `export { alpha } from '${feature}';\n`,
  'lib/data/ext.tsx': `export { alpha } from '${feature}';\n`,
  'lib/data/ext.jsx': `export { alpha } from '${feature}';\n`,
  'lib/data/ext.mjs': `export { alpha } from '${feature}';\n`,
  'lib/data/ext.cjs': `module.exports = require('${feature}');\n`,
  // Features don't import each other, not even by the entry.
  'lib/features/beta/other.ts': `export { alpha } from '${feature}';\n`,
  'lib/features/beta/relative.ts': `export { alpha } from '../alpha/index.js';\n`,
  'lib/features/beta/Other.svelte': script('lang="ts"', `import "${feature}";`),
  'lib/features/beta/sub/relative2.ts': `export { alpha } from '../../alpha/index.js';\n`,
  'lib/features/beta/sub/deeper/relative3.ts': `export { alpha } from '../../../alpha/index.js';\n`,
  'lib/features/beta/route.ts': `export { load } from '../../../routes/+layout.js';\n`,
  // A feature is reached through its entry file only, from anywhere.
  'lib/unmoved-inside.ts': `export { state } from '${inside}';\n`,
  'lib/Unmoved.svelte': script(
    'lang="ts"',
    'import Alpha from "./features/alpha/Alpha.svelte";\n  console.log(Alpha);',
  ),
  'routes/inside.ts': `export { state } from '${inside}';\n`,
};

// Biome's own suppression comments silence a plugin, and Biome has no setting
// to refuse them. So the plugin can't hold these files to the rules: a walk of
// the tree finds the comment instead, see suppressionsIn.
const suppressed: Record<string, string> = {
  'lib/data/ignored-plugin.ts': `// biome-ignore lint/plugin: probe\nexport { alpha } from '${feature}';\n`,
  'lib/data/ignored-lint.ts': `// biome-ignore lint: probe\nexport { alpha } from '${feature}';\n`,
  'lib/data/ignored-all-plugin.ts': `// biome-ignore-all lint/plugin: probe\nexport { alpha } from '${feature}';\n`,
  'lib/data/ignored-all-lint.ts': `// biome-ignore-all lint: probe\nexport { alpha } from '${feature}';\n`,
  // Biome names a plugin's rule after its file, so this is the whole name.
  'lib/data/ignored-named.ts': `// biome-ignore lint/plugin/import-layers: probe\nexport { alpha } from '${feature}';\n`,
  'lib/data/ignored-all-named.ts': `// biome-ignore-all lint/plugin/import-layers: probe\nexport { alpha } from '${feature}';\n`,
  'lib/data/ignored-start-named.ts': `// biome-ignore-start lint/plugin/import-layers: probe\nexport { alpha } from '${feature}';\n// biome-ignore-end lint/plugin/import-layers\n`,
  // A value in brackets after the category still names it.
  'lib/data/ignored-value.ts': `// biome-ignore lint/plugin(x): probe\nexport { alpha } from '${feature}';\n`,
  'lib/data/ignored-lint-value.ts': `// biome-ignore lint(x): probe\nexport { alpha } from '${feature}';\n`,
  'lib/data/ignored-all-value.ts': `// biome-ignore-all lint/plugin(x): probe\nexport { alpha } from '${feature}';\n`,
  'lib/data/ignored-all-lint-value.ts': `// biome-ignore-all lint(x): probe\nexport { alpha } from '${feature}';\n`,
  'lib/data/ignored-start-value.ts': `// biome-ignore-start lint/plugin(x): probe\nexport { alpha } from '${feature}';\n// biome-ignore-end lint/plugin(x)\n`,
  'lib/data/IgnoredValue.svelte': script(
    'lang="ts"',
    `// biome-ignore lint/plugin(x): probe\n  import "${feature}";`,
  ),
  'lib/data/IgnoredLintValue.svelte': script(
    'lang="ts"',
    `// biome-ignore-all lint(x): probe\n  import "${feature}";`,
  ),
  'lib/data/IgnoredNamed.svelte': script(
    'lang="ts"',
    `// biome-ignore lint/plugin/import-layers: probe\n  import "${feature}";`,
  ),
  'lib/data/IgnoredAllNamed.svelte': script(
    'lang="ts"',
    `// biome-ignore-all lint/plugin/import-layers: probe\n  import "${feature}";`,
  ),
  'lib/data/IgnoredPlugin.svelte': script(
    'lang="ts"',
    `// biome-ignore lint/plugin: probe\n  import "${feature}";`,
  ),
  'lib/data/IgnoredAllLint.svelte': script(
    'lang="ts"',
    `// biome-ignore-all lint: probe\n  import "${feature}";`,
  ),
};

// Ways around the rules above, which are banned outright: the layer rule can't
// see where they lead.
const rootRelative = '/src/lib/features/alpha/state.svelte';
const restricted: Record<string, string> = {
  'lib/data/glob.ts': `export const all = import.meta.glob('../features/alpha/*.ts');\n`,
  'lib/unmoved-glob.ts': `export const all = import.meta.glob('./features/*/state.svelte.ts', { eager: true });\n`,
  'lib/ui/Glob.svelte': script(
    'lang="ts"',
    'console.log(import.meta.glob("../features/alpha/*"));',
  ),
  'lib/data/glob-non-null.ts': `export const all = import.meta!.glob('../features/alpha/*.ts');\n`,
  'lib/data/glob-cast.ts': `export const all = (import.meta as any).glob('../features/alpha/*.ts');\n`,
  'lib/data/glob-double-cast.ts': `export const all = (import.meta as unknown as Globber).glob('../features/alpha/*.ts');\n`,
  'lib/data/root-import.ts': `export { state } from '${rootRelative}';\n`,
  'lib/data/root-all.ts': `export * from '/web${rootRelative}';\n`,
  'routes/root-dynamic.ts': `export const load = () => import('${rootRelative}');\n`,
  'routes/root-type.ts': `export type A = import('${rootRelative}').Alpha;\n`,
  'lib/ui/Root.svelte': script('lang="ts"', `import "${rootRelative}";`),
  // A feature is a folder. A file beside them could pass one on to another.
};

// Written to the fixture with the rest, but no plugin sees them: see looseIn.
const loose: Record<string, string> = {
  'lib/features/loose.ts': `export { alpha } from './alpha/index.js';\n`,
  'lib/features/Loose.svelte': '<p>loose</p>\n',
};

// Biome doesn't parse the expressions in a component's markup, so a dynamic
// import there reaches no plugin. A walk of the tree finds it instead.
const markupImport = `{#await import("${feature}") then m}<p>{m.alpha}</p>{/await}\n`;

const allowed: Record<string, string> = {
  'lib/unmoved-entry.ts': `export { alpha } from '${feature}';\n`,
  'routes/entry.ts': `export { alpha } from '${feature}';\n`,
  'lib/features/beta/sub/own.ts': `export { beta } from '../index.js';\n`,
  'lib/features/beta/within.ts': `export { beta } from './index.js';\n`,
  'lib/features/beta/layers.ts': `export { api } from '#lib/data/api.js';\nexport { part } from '#lib/ui/part.js';\nexport { unmoved } from '#lib/unmoved.js';\n`,
  'lib/data/within.ts': `export { api } from './api.js';\n`,
  'lib/data/unmoved-value.ts': `export { unmoved } from '#lib/unmoved.js';\n`,
  'lib/ui/within.ts': `export { part } from './part.js';\n`,
  'lib/ui/data-type.ts': `import type { Api } from '#lib/data/api.js';\nexport type A = Api;\n`,
  'lib/ui/data-type-query.ts': `export type A = import('../data/api.js').Api;\n`,
  'lib/ui/DataType.svelte': script(
    'lang="ts"',
    'import type { Api } from "#lib/data/api.js";\n  let { n }: { n: Api } = $props();',
  ),
  'lib/ui/DataTypeModule.svelte': script(
    'module lang="ts"',
    'export type { Api } from "#lib/data/api.js";',
  ),
};

// Biome reads one script block of a component: with both, the module one. So a
// second run lints a copy of each such component with its module block blanked,
// line for line, which leaves the instance block for the plugin to read.
const withBothBlocks: Record<string, string> = {
  'lib/ui/ModuleAndInstance.svelte': `${script(
    'module lang="ts"',
    'export const a = 1;',
  )}${script('lang="ts"', `import "${feature}";`)}`,
};

const scriptBlock =
  /^<script(?<attrs>(?:"[^"]*"|'[^']*'|[^>"'])*)>[\s\S]*?<\/script>/gm;
const isModule = (attrs: string) => /\smodule(?=[\s=]|$)/.test(attrs);

// The component without its module block, or nothing when it hasn't both.
const instanceOnly = (source: string) => {
  const blocks = [...source.matchAll(scriptBlock)];
  const modules = blocks.filter((b) => isModule(b.groups?.attrs ?? ''));
  if (modules.length === 0 || modules.length === blocks.length) return;
  return modules.reduce(
    (out, [block]) => out.replace(block, () => block.replace(/[^\n]/g, '')),
    source,
  );
};

const temp = () =>
  realpathSync(mkdtempSync(path.join(tmpdir(), 'import-layers-')));

// Runs the real biome.json and plugin over these files, laid out as web/src.
const lint = (into: string, files: Record<string, string>) => {
  const write = (rel: string, body: string) => {
    mkdirSync(path.dirname(path.join(into, rel)), { recursive: true });
    writeFileSync(path.join(into, rel), body);
  };
  // The copy isn't a git checkout, so Biome has no ignore file to read.
  write(
    'biome.json',
    JSON.stringify({
      ...JSON.parse(read('biome.json')),
      vcs: { enabled: false },
    }),
  );
  for (const file of [
    'web/package.json',
    '.editorconfig',
    'biome.grandfathered.jsonc',
    'scripts/biome/import-layers.grit',
  ])
    write(file, read(file));
  for (const [file, body] of Object.entries(files))
    write(`web/src/${file}`, body);

  const run = Bun.spawnSync(
    [
      path.join(root, 'node_modules/.bin/biome'),
      'lint',
      '--reporter=json',
      '--max-diagnostics=1000',
      'web/src',
    ],
    { cwd: into },
  );
  const reported = new Map<string, string[]>();
  if (run.exitCode > 1)
    throw new Error(run.stdout.toString() + run.stderr.toString());
  for (const d of JSON.parse(run.stdout.toString()).diagnostics as {
    category: string;
    message: string;
    location: { path: string };
  }[]) {
    // The fixtures break other Biome rules too, which isn't the point here.
    if (d.category !== 'plugin') continue;
    const file = path.relative('web/src', d.location.path);
    reported.set(file, [...(reported.get(file) ?? []), d.message]);
  }
  return { exitCode: run.exitCode, reported };
};

const instanceViolations = (webSrc: string) => {
  const files: Record<string, string> = {};
  for (const file of readdirSync(webSrc, { recursive: true }) as string[]) {
    if (!file.endsWith('.svelte')) continue;
    const stripped = instanceOnly(
      readFileSync(path.join(webSrc, file), 'utf8'),
    );
    if (stripped) files[file] = stripped;
  }
  const into = temp();
  try {
    return Object.fromEntries(lint(into, files).reported);
  } finally {
    rmSync(into, { recursive: true, force: true });
  }
};

const dir = temp();
let reported = new Map<string, string[]>();
let exitCode = 0;

beforeAll(() => {
  ({ exitCode, reported } = lint(dir, {
    ...targets,
    ...forbidden,
    ...restricted,
    ...suppressed,
    ...loose,
    'lib/ui/Markup.svelte': markupImport,
    ...withBothBlocks,
    ...allowed,
  }));
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('the command fails', () => {
  expect(exitCode).toBe(1);
});

test.each(Object.keys(forbidden))('%s is rejected', (file) => {
  expect(reported.get(file)).toBeDefined();
});

test.each(Object.keys(restricted))('%s is banned', (file) => {
  expect(reported.get(file)?.join('\n')).toMatch(
    /isn't checked against the layers/,
  );
});

test.each(Object.keys(allowed))('%s is allowed', (file) => {
  expect(reported.get(file)).toBeUndefined();
});

test('nothing else is reported', () => {
  const expected = { ...forbidden, ...restricted };
  expect([...reported.keys()].filter((f) => !(f in expected))).toEqual([]);
});

test('the instance script beside a module script is checked', () => {
  expect(Object.keys(instanceViolations(path.join(dir, 'web/src')))).toEqual(
    Object.keys(withBothBlocks),
  );
});

// What that run found already there. Neither is only a change of specifier:
// the filters entry doesn't export what FilterPill takes, and it exports
// components, while PipelineDialog imports ApproveRuns by its file to load it
// apart from the page. Take a line out when its import is fixed.
const throughEntry = 'import a feature through its index.ts';
const known = {
  'lib/FilterPill.svelte': [throughEntry],
  'lib/dialogs/PipelineDialog.svelte': [throughEntry, throughEntry],
};

test('no instance script beside a module script breaks the rules', () => {
  expect(instanceViolations(path.join(root, 'web/src'))).toEqual(known);
});

// A file loose in lib/features is in no feature, and a markup-only component
// has no script for a plugin to run on. So this one is a walk of the tree, over
// the real one and over the fixture.
const looseIn = (webSrc: string) =>
  readdirSync(path.join(webSrc, 'lib/features'), { withFileTypes: true })
    .filter((e) => !e.isDirectory())
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b));

test('lib/features holds feature folders only', () => {
  expect(looseIn(path.join(root, 'web/src'))).toEqual([]);
});

test('a file loose in lib/features is found', () => {
  expect(looseIn(path.join(dir, 'web/src'))).toEqual([
    'Loose.svelte',
    'loose.ts',
  ]);
});

const markupImportsIn = (webSrc: string) =>
  (readdirSync(webSrc, { recursive: true }) as string[])
    .filter((f) => f.endsWith('.svelte'))
    .filter((f) =>
      /\bimport\s*\(/.test(
        readFileSync(path.join(webSrc, f), 'utf8').replace(
          /<script[\s\S]*?<\/script>/g,
          '',
        ),
      ),
    )
    .sort((a, b) => a.localeCompare(b));

test('no component imports in its markup', () => {
  expect(markupImportsIn(path.join(root, 'web/src'))).toEqual([]);
});

test('an import in markup is found', () => {
  expect(markupImportsIn(path.join(dir, 'web/src'))).toEqual([
    'lib/ui/Markup.svelte',
  ]);
});

test('no file sits more than two folders below a feature folder', () => {
  const features = path.join(root, 'web/src/lib/features');
  const deep = (readdirSync(features, { recursive: true }) as string[]).filter(
    (f) => f.split(path.sep).length > 4,
  );
  expect(deep).toEqual([]);
});

// A comment that names the plugin, or all of lint, switches the import rules
// off for its file or its next line. Biome names the plugin's rule after its
// file (lint/plugin/import-layers), so anything after lint/plugin/ counts: a
// rename of the file must not open a gap. Comments for other rules are fine.
const silencesPlugin =
  /biome-ignore(?:-all|-start)?\s+(?:lint(?:\/plugin(?:\/[^\s:(]*)?)?|plugin)(?:\([^)]*\))?(?=[\s:]|$)/;

const suppressionsIn = (webSrc: string) =>
  (readdirSync(webSrc, { recursive: true }) as string[])
    .filter((f) => /\.(?:[cm]?[jt]sx?|svelte)$/.test(f))
    .filter((f) =>
      silencesPlugin.test(readFileSync(path.join(webSrc, f), 'utf8')),
    )
    .sort((a, b) => a.localeCompare(b));

test.each([
  '// biome-ignore lint: x',
  '// biome-ignore lint/plugin: x',
  '// biome-ignore lint/plugin/import-layers: x',
  '// biome-ignore lint/plugin/renamed: x',
  '// biome-ignore lint/plugin/: x',
  '// biome-ignore plugin: x',
  '// biome-ignore-all lint/plugin/import-layers: x',
  '// biome-ignore-start lint/plugin/import-layers: x',
  '// biome-ignore lint/plugin/import-layers',
  '// biome-ignore lint(x): x',
  '// biome-ignore lint/plugin(x): x',
  '// biome-ignore lint/plugin(x y): x',
  '// biome-ignore lint/plugin(): x',
  '// biome-ignore lint/plugin/import-layers(x): x',
  '// biome-ignore-all lint(x): x',
  '// biome-ignore-start lint/plugin(x): x',
])('%s is a comment that silences the plugin', (comment) => {
  expect(silencesPlugin.test(comment)).toBe(true);
});

test.each([
  '// biome-ignore lint/suspicious/noExplicitAny: x',
  '// biome-ignore lint/style/useConst: x',
  '// biome-ignore lint/pluginish: x',
  '// biome-ignore format: x',
  '// biome-ignore lint/suspicious(x): x',
  '// biome-ignore lint/suspicious/noExplicitAny(x): x',
  '// biome-ignore lint/pluginish(x): x',
])('%s is left alone', (comment) => {
  expect(silencesPlugin.test(comment)).toBe(false);
});

test('no file silences the import rules', () => {
  expect(suppressionsIn(path.join(root, 'web/src'))).toEqual([]);
});

test('a comment that silences the import rules is found', () => {
  expect(suppressionsIn(path.join(dir, 'web/src'))).toEqual(
    Object.keys(suppressed).sort((a, b) => a.localeCompare(b)),
  );
});
