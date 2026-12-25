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
  test('the card is not a scroll container, which would take the sticky header from the page', () => {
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

  test('the sticky header keeps its card corners where a popover lifts the clip', () => {
    expect(rulesFor('section.board > .board-head').join(';')).toMatch(
      /border-radius:\s*var\(--radius\) var\(--radius\) 0 0/,
    );
  });

  test('a focused control scrolls into view below the header, not under it (WCAG 2.4.11)', () => {
    expect(rulesFor('html:has(section.board)').join(';')).toMatch(
      /scroll-padding-top:\s*calc\(var\(--board-head-h, 6rem\) \+ 8px\)/,
    );
  });

  test('a page with no sticky card header keeps the browser default scroll padding', () => {
    expect(rulesFor('html').join(';')).not.toMatch(/scroll-padding-top/);
  });

  test('a short viewport releases it and its scroll padding', () => {
    expect(css).toMatch(
      /@media \(height <= 480px\)\s*\{\s*html:has\(section\.board\)\s*\{\s*scroll-padding-top:\s*0/,
    );
    expect(css).toMatch(
      /@media \(height <= 480px\)\s*\{[^@]*?section\.board > \.board-head\s*\{\s*position:\s*static/,
    );
  });

  test('a phone header with visible bulk buttons is released', () => {
    expect(css).toMatch(
      /section\.board\s*> \.board-head:has\(\.bulk-action:not\(\[hidden\]\) > button:not\(\[data-idle\]\)\)\s*\{\s*position:\s*static/,
    );
  });
});
