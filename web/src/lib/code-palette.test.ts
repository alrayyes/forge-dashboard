/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Token colours are text, so each needs 4.5:1 (WCAG 1.4.3) against every
// background a code block sits on, in both colour schemes (#6841). Forced
// colours drops them: the block falls back to plain text.
const CSS = readFileSync(resolve(import.meta.dir, '../style.css'), 'utf8');

// The body of the first rule whose selector is exactly `selector`.
function rule(selector: string, within = CSS): string {
  const start = within.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no rule for ${selector}`);
  const open = within.indexOf('{', start);
  return within.slice(open + 1, within.indexOf('}', open));
}
function vars(body: string): Record<string, string> {
  return Object.fromEntries(
    [...body.matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)].map((m) => [
      m[1],
      m[2],
    ]),
  );
}

const darkMedia = CSS.slice(
  CSS.indexOf('@media (prefers-color-scheme: dark) {\n  :root:not'),
);
const schemes = {
  light: vars(rule(':root')),
  'dark (system)': vars(rule(':root:not([data-theme="light"])', darkMedia)),
  'dark (chosen)': vars(rule(':root[data-theme="dark"]')),
};

const channel = (v: number) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return (
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255)
  );
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// The tokens the theme can name (shiki's CSS-variables theme).
const TOKENS = [
  'constant',
  'string',
  'comment',
  'keyword',
  'parameter',
  'function',
  'string-expression',
  'punctuation',
  'link',
];

describe('code palette', () => {
  for (const [scheme, v] of Object.entries(schemes)) {
    for (const token of TOKENS) {
      for (const bg of ['--surface', '--surface-sunken']) {
        test(`${scheme}: ${token} on ${bg} is at least 4.5:1`, () => {
          const colour = v[`--tok-token-${token}`];
          expect(colour).toBeDefined();
          expect(contrast(colour, v[bg])).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  }

  test('every token has a class that reads its variable', () => {
    for (const token of TOKENS) {
      expect(rule(`.tok-${token}`)).toContain(`var(--tok-token-${token})`);
    }
  });

  test('forced colours falls back to the plain text colour', () => {
    const forced = CSS.slice(CSS.indexOf('/* code tokens, forced colours */'));
    const body = rule('[class^="tok-"]', forced);
    expect(body).toContain('color: inherit');
  });
});
