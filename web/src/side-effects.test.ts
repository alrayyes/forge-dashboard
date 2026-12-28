/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

// A module imported only for what it does (`import './x'`) is dropped from a
// build unless `sideEffects` in package.json names it.

const WEB = join(import.meta.dir, '..');
const listed: string[] = JSON.parse(
  readFileSync(join(WEB, 'package.json'), 'utf8'),
).sideEffects;

// Component tests are left out: Vitest doesn't drop anything.
const sources = [
  ...new Bun.Glob('{src,.storybook}/**/*.{ts,svelte}').scanSync({
    cwd: WEB,
    dot: true,
  }),
].filter((file) => !/\.(component|test)\.ts$/.test(file));

function imported(file: string): string[] {
  const source = readFileSync(join(WEB, file), 'utf8');
  return [...source.matchAll(/^\s*import ['"]([.#][^'"]+)['"]/gm)]
    .map(([, from]) =>
      from.startsWith('#lib/')
        ? join('src/lib', from.slice('#lib/'.length))
        : relative(WEB, resolve(WEB, dirname(file), from)),
    )
    .map((path) => path.replace(/\.js$/, '.ts'))
    .map((path) => (/\.[a-z]+$/.test(path) ? path : `${path}.ts`));
}

test('every module imported for its effect is listed in sideEffects', () => {
  const dropped = sources
    .flatMap(imported)
    .filter(
      (path) =>
        !listed.some((pattern) =>
          new Bun.Glob(pattern.replace(/^\.\//, '')).match(path),
        ),
    );

  expect([...new Set(dropped)].sort()).toEqual([]);
});
