/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveSlug } from '#lib/help/docs-list.js';

// The app points at its own Help pages, never at a docs file on a code host
// (#6852, criterion 4), and every /help/<slug> it names opens something.

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name))
      : /\.(svelte|ts)$/.test(e.name)
        ? [join(dir, e.name)]
        : [],
  );
const sources = files(import.meta.dir).filter(
  (f) => !f.endsWith('help-links.test.ts'),
);

test('no link into a docs file on a code host remains in web/src', () => {
  const found = sources.filter((f) =>
    /github\.com\/[^\s'"`]*\/blob\/[^\s'"`]*\/docs\//.test(
      readFileSync(f, 'utf8'),
    ),
  );
  expect(found).toEqual([]);
});

test('every /help/<slug> a source names opens a page', () => {
  const bad: string[] = [];
  for (const f of sources.filter((s) => !/\.(test|component)\.ts$/.test(s))) {
    for (const m of readFileSync(f, 'utf8').matchAll(
      /\/help\/([a-z0-9-]+)(?=[#'"`\s)])/g,
    )) {
      if (m[1] !== 'pictures' && !resolveSlug(m[1])) bad.push(`${f}: ${m[1]}`);
    }
  }
  expect(bad).toEqual([]);
});
