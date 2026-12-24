/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Glob } from 'bun';

// One rule for every filter (#8494): a dropdown built from the board's data
// lists no entry that would show nothing, and a pill with nothing to show is
// dimmed and stays pressable. Checked over the sources, so a new filter can't
// skip it. docs/design/pull-request-pages.md, "Choices with no results".

const SRC = join(import.meta.dir, '..');

const sources = [...new Glob('**/*.{svelte,ts}').scanSync(SRC)]
  .filter((path) => !/\.(test|component|stories)\./.test(path))
  .map((path) => ({
    path,
    text: readFileSync(join(SRC, path), 'utf8'),
  }));

// Sort and Group by order the list rather than filter it.
const ORDERING = 'lib/features/filters/list-controls.ts';

describe('every filter', () => {
  test('reads the sources it is meant to check', () => {
    expect(sources.map((s) => s.path)).toContain('lib/FilterPill.svelte');
    expect(sources.map((s) => s.path)).toContain(ORDERING);
  });

  test('draws no dropdown entry marked "(none)"', () => {
    const offenders = sources
      .filter((s) => s.path !== ORDERING && /\(none\)[`'"<]/.test(s.text))
      .map((s) => s.path);

    expect(offenders).toEqual([]);
  });

  test('marks an empty pill only through FilterPill', () => {
    const offenders = sources
      .filter(
        (s) =>
          s.path !== 'lib/FilterPill.svelte' &&
          /['"]data-no-match['"]\s*:/.test(s.text),
      )
      .map((s) => s.path);

    expect(offenders).toEqual([]);
  });

  test('natively disables no pill', () => {
    const offenders = sources.flatMap((s) =>
      [...s.text.matchAll(/<FilterPill\b[\s\S]*?<\/FilterPill>/g)]
        .filter(([tag]) => /\s(aria-)?disabled\b|\{disabled\}/.test(tag))
        .map(() => s.path),
    );

    expect(offenders).toEqual([]);
  });
});
