/// <reference types="bun" />
// The import rules in eslint.config.mjs pass silently when they stop working: a
// parser that drops type imports, or a resolver that can't follow `#lib`, still
// exits 0. So this runs the real config and the real command over a throwaway
// copy of the web app's layout, holding one violation or one allowed import per
// file.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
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
  'lib/data/disabled.ts': `/* eslint-disable */\nexport { alpha } from '${feature}';\n`,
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
  'lib/ui/Markup.svelte': `{#await import("${feature}") then m}<p>{m.alpha}</p>{/await}\n`,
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
  'lib/features/beta/route.ts': `export { load } from '../../../routes/+layout.js';\n`,
  // A feature is reached through its entry file only, from anywhere.
  'lib/unmoved-inside.ts': `export { state } from '${inside}';\n`,
  'lib/Unmoved.svelte': script(
    'lang="ts"',
    'import Alpha from "./features/alpha/Alpha.svelte";\n  console.log(Alpha);',
  ),
  'routes/inside.ts': `export { state } from '${inside}';\n`,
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
  'lib/features/loose.ts': `export { alpha } from './alpha/index.js';\n`,
  'lib/features/Loose.svelte': '<p>loose</p>\n',
};

const allowed: Record<string, string> = {
  'lib/unmoved-entry.ts': `export { alpha } from '${feature}';\n`,
  'routes/entry.ts': `export { alpha } from '${feature}';\n`,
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

// realpath: ESLint reports real paths, and a temp dir can be a symlink.
const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'import-layers-')));
const reported = new Map<string, string[]>();
let exitCode = 0;

beforeAll(() => {
  const write = (rel: string, body: string) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), body);
  };
  write('web/package.json', read('web/package.json'));
  for (const [file, body] of Object.entries({
    ...targets,
    ...forbidden,
    ...restricted,
    ...allowed,
  }))
    write(`web/src/${file}`, body);

  // The arguments of `bun run lint:layers`, so a change there is tested too.
  const [command, ...args] = (
    JSON.parse(read('package.json')) as { scripts: Record<string, string> }
  ).scripts['lint:layers'].split(' ');
  const run = Bun.spawnSync(
    [
      path.join(root, 'node_modules/.bin', command),
      '--config',
      path.join(root, 'eslint.config.mjs'),
      '--format',
      'json',
      ...args,
    ],
    { cwd: dir },
  );
  exitCode = run.exitCode;
  if (exitCode > 1) throw new Error(run.stderr.toString());
  for (const result of JSON.parse(run.stdout.toString()) as {
    filePath: string;
    messages: { ruleId: string | null; message: string }[];
  }[]) {
    if (result.messages.length === 0) continue;
    reported.set(
      path.relative(path.join(dir, 'web/src'), result.filePath),
      result.messages.map((m) => m.ruleId ?? m.message),
    );
  }
}, 60_000);

afterAll(() => rmSync(dir, { recursive: true, force: true }));

test('the command fails', () => {
  expect(exitCode).toBe(1);
});

test.each(Object.keys(forbidden))('%s is rejected', (file) => {
  expect(reported.get(file)).toContain('boundaries/dependencies');
});

test.each(Object.keys(restricted))('%s is banned', (file) => {
  expect(reported.get(file)).toContain('no-restricted-syntax');
});

test.each(Object.keys(allowed))('%s is allowed', (file) => {
  expect(reported.get(file)).toBeUndefined();
});

test('nothing else is reported', () => {
  const expected = { ...forbidden, ...restricted };
  expect([...reported.keys()].filter((f) => !(f in expected))).toEqual([]);
});
