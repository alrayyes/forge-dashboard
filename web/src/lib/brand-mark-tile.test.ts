/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// The logo tile must read as a mark on the dark page, not a stray glyph: it is
// lifted off --bg and carries a 1px inset edge. One tile colour serves both
// themes, and the glyph keeps 3:1 against it. This is a design choice, not
// WCAG 1.4.11: logos are exempt from non-text contrast.
// https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
// https://github.com/alrayyes/forge-dashboard/issues/6123

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const layout = readFileSync(
  new URL('../routes/(app)/+layout.svelte', import.meta.url),
  'utf8',
);

const TILE = '#172133';
const GLYPH = '#eef1f6';
const EDGE = 'inset 0 0 0 1px rgba(238, 241, 246, 0.14)';

function luminance(hex: string): number {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// Declarations of every rule whose selector list is exactly `selector`.
function rule(selector: string): string {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const list = m[1]
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(',')
      .map((x) => x.trim());
    if (list.includes(selector)) return m[2];
  }
  return '';
}

describe('brand mark tile', () => {
  test('is the lifted colour', () => {
    expect(css).toMatch(new RegExp(`--brand-mark-bg:\\s*${TILE};`));
  });

  test('is one colour in both themes', () => {
    const overridden = [
      ...css.matchAll(/:root\[data-theme="dark"\][^{]*\{([^{}]*)\}/g),
    ].some((m) => m[1].includes('--brand-mark-bg'));
    expect(overridden).toBe(false);
    expect(css).not.toMatch(
      /prefers-color-scheme[^{]*\{[^{}]*\{[^}]*--brand-mark-bg/,
    );
  });

  test('draws a 1px inset edge', () => {
    expect(rule('.brand-mark')).toContain(`box-shadow: ${EDGE}`);
  });

  test('the glyph keeps 3:1 against the tile', () => {
    expect(layout).toContain(`stroke="${GLYPH}"`);
    expect(ratio(GLYPH, TILE)).toBeGreaterThanOrEqual(3);
  });
});
