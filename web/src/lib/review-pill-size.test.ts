/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// The row's comment pill is as readable as the filter pills beside it: 13px
// text, a 14px icon, an 8px dot, and a quiet count in --ink-2 rather than the
// faint --ink-3 (#8254). The sizes are read from the component, the colour is
// measured against the row's own surface in both themes. axe can't carry the
// colour check: a single digit is "incomplete" for its color-contrast rule.
// https://github.com/alrayyes/forge-dashboard/issues/1527
// 4.5:1 is WCAG 2.2 1.4.3 for text, and 13px is not large text.
// https://www.w3.org/TR/WCAG22/#contrast-minimum

const pill = readFileSync(
  new URL('./features/rows/ReviewPill.svelte', import.meta.url),
  'utf8',
);
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');

function block(source: string, selector: string): string {
  const start = source.indexOf(selector);
  if (start < 0) throw new Error(`no ${selector}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i);
  }
  throw new Error(`unclosed ${selector}`);
}

const declared = (body: string, prop: string) =>
  body.match(new RegExp(`(?:^|[\\s;])${prop}:\\s*([^;]+?)\\s*;`))?.[1];

function tokens(body: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+):\s*([^;]+);/g)) {
    found.set(m[1], m[2].trim());
  }
  return found;
}

const light = tokens(block(css, ':root {'));
const themes: [string, Map<string, string>][] = [
  ['light', light],
  [
    'prefers-color-scheme: dark',
    new Map([
      ...light,
      ...tokens(
        block(
          block(css, '@media (prefers-color-scheme: dark)'),
          ':root:not([data-theme="light"])',
        ),
      ),
    ]),
  ],
  [
    'data-theme=dark',
    new Map([...light, ...tokens(block(css, ':root[data-theme="dark"]'))]),
  ],
];

function resolve(value: string, theme: Map<string, string>): string {
  const ref = value.match(/^var\((--[\w-]+)\)$/);
  if (!ref) return value;
  const next = theme.get(ref[1]);
  if (!next) throw new Error(`${ref[1]} is not defined`);
  return resolve(next, theme);
}

// https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
function luminance(hex: string): number {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const style = pill.slice(pill.indexOf('<style>'));
const base = block(style, ':global(.review-pill) {');

describe('the comment pill is the size of the filter pills (#8254)', () => {
  test('the text is 0.8125rem', () => {
    expect(declared(base, 'font-size')).toBe('0.8125rem');
  });

  test('the icon is 14px', () => {
    expect(pill).toMatch(/<svg\s+width="14"\s+height="14"/);
  });

  test('the open dot is 8px', () => {
    const dot = block(style, ':global(.review-pill .dot) {');
    expect(declared(dot, 'width')).toBe('8px');
    expect(declared(dot, 'height')).toBe('8px');
  });

  test('the quiet count is --ink-2, with no visible border', () => {
    expect(declared(base, 'color')).toBe('var(--ink-2)');
    expect(declared(base, 'border')).toBe('1px solid transparent');
  });

  test('the 28px drawn height is kept', () => {
    expect(declared(base, 'min-height')).toBe('28px');
  });

  // In the title cell it sits among the chips, so it takes their size (#8473).
  test("the title cell's pill is 24px at the chip text size", () => {
    const chip = block(style, ':global(.title-cell .review-pill) {');
    expect(declared(chip, 'min-height')).toBe('24px');
    expect(declared(chip, 'font-size')).toBe('0.75rem');
  });

  for (const [name, theme] of themes) {
    test(`the quiet count reads at 4.5:1 on the row in the ${name} theme`, () => {
      const ink = resolve(declared(base, 'color') ?? '', theme);
      for (const surface of ['--surface', '--surface-sunken']) {
        const r = ratio(ink, resolve(`var(${surface})`, theme));
        expect(r).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});
