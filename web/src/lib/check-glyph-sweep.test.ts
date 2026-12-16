import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Glob } from 'bun';

// The shared check glyph paints itself (#7672, #7371), so no container has to
// reach it with a rule. Another place that draws the class by hand must be
// named here, so a new one is looked at rather than found on screen.
const DRAWN_BY_HAND = ['PipelineDialog.svelte'];

test('the check glyph component sets its own fill and stroke', () => {
  const css = readFileSync(`${import.meta.dir}/ui/CheckGlyphs.svelte`, 'utf8');
  expect(css).toMatch(/:where\(\.check-glyph\)\)\s*\{[^}]*fill: none;/);
  expect(css).toMatch(
    /:where\(\.check-glyph\)\)\s*\{[^}]*stroke: currentColor;/,
  );
});

test('only the glyph component and the named places draw an svg of the class', () => {
  const found: string[] = [];
  for (const file of new Glob('**/*.svelte').scanSync(import.meta.dir)) {
    if (file.endsWith('.stories.svelte') || file.endsWith('CheckGlyphs.svelte'))
      continue;
    if (
      /class="check-glyph\b/.test(
        readFileSync(`${import.meta.dir}/${file}`, 'utf8'),
      )
    )
      found.push(file.split('/').pop() as string);
  }
  expect(found.sort()).toEqual(DRAWN_BY_HAND);
});
