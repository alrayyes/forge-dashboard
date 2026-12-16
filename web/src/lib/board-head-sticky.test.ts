/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// The list card header stays in view while the list scrolls (#6350). It is
// released when it is tall (a phone with stacked bulk buttons) and when the
// viewport is short, which is what 400% text leaves, so enlarged text still
// reflows. Read from the stylesheet, since bun has no layout.

const css = readFileSync(
  new URL('../style.css', import.meta.url),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

function rulesFor(selector: string): string[] {
  const found: string[] = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').some((s) => s.trim() === selector)) found.push(m[2]);
  }
  return found;
}

describe('card header stays in view', () => {
  test('the card does not clip with overflow hidden, which would scroll it in place of the page', () => {
    expect(rulesFor('section.board').join(';')).not.toMatch(
      /overflow:\s*hidden/,
    );
  });

  test('the card header sticks to the top of the page', () => {
    expect(rulesFor('section.board > .board-head').join(';')).toMatch(
      /position:\s*sticky/,
    );
  });

  test('the sticky header is opaque so rows do not show through', () => {
    expect(rulesFor('section.board > .board-head').join(';')).toMatch(
      /background:\s*var\(--surface\)/,
    );
  });

  test('a short viewport releases it', () => {
    expect(css).toMatch(
      /@media \(height <= 480px\)\s*\{\s*section\.board > \.board-head\s*\{\s*position:\s*static/,
    );
  });

  test('a phone header with visible bulk buttons is released', () => {
    expect(css).toMatch(
      /section\.board > \.board-head:has\(\.bulk-action:not\(\[hidden\]\)\)\s*\{\s*position:\s*static/,
    );
  });
});
