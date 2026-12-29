/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Without a unicode-range a browser can't tell the Latin Extended file from
// the Latin one, so it downloads both for every page.
// https://github.com/alrayyes/forge-dashboard/issues/8706

const read = (path: string) =>
  readFileSync(join(import.meta.dir, path), 'utf8');

const FAMILIES = { sans: [400, 500, 600, 700], mono: [400, 500, 600] };
const SUBSETS = ['latin', 'latin-ext'] as const;

// Named by fontsource's sheets and left to the fallback font here: two control
// characters and the combining accents.
const NOT_CLAIMED = [0x0, 0xd, 0x300, 0x301, 0x303, 0x309, 0x323];
// Named by fontsource's latin-ext sheets too, and the latin face's job here:
// both spaces and the modifier apostrophe.
const LEFT_TO_LATIN = [0x20, 0xa0, 0x2bc];
const EXCEPTIONS = {
  latin: NOT_CLAIMED,
  'latin-ext': [...NOT_CLAIMED, ...LEFT_TO_LATIN],
};

const layout = read('routes/+layout.svelte');
const faces = read('fonts.css').match(/@font-face\s*\{[^}]*\}/g) ?? [];

const codePoints = (css: string) => {
  const list = css.match(/unicode-range:([^;]*);/)?.[1] ?? '';
  return [...list.matchAll(/U\+([0-9a-f]+)(?:-([0-9a-f]+))?/gi)].flatMap(
    (m) => {
      const from = Number.parseInt(m[1], 16);
      const to = Number.parseInt(m[2] ?? m[1], 16);
      return Array.from({ length: to - from + 1 }, (_, i) => from + i);
    },
  );
};

describe('the app fonts', () => {
  test('the root layout loads them from fonts.css alone', () => {
    expect(layout).toContain('../fonts.css');
    expect(layout).not.toContain('@fontsource/ibm-plex');
  });

  for (const [family, weights] of Object.entries(FAMILIES)) {
    for (const weight of weights) {
      describe(`${family} ${weight}`, () => {
        const face = (subset: string) =>
          faces.find((f) =>
            f.includes(
              `ibm-plex-${family}/files/ibm-plex-${family}-${subset}-${weight}-normal.woff2`,
            ),
          ) ?? '';
        // Fontsource's own sheet for the same file.
        const theirs = (subset: string) =>
          readFileSync(
            Bun.resolveSync(
              `@fontsource/ibm-plex-${family}/${subset}-${weight}.css`,
              import.meta.dir,
            ),
            'utf8',
          );

        for (const subset of SUBSETS) {
          test(`${subset} swaps in`, () => {
            expect(face(subset)).toContain('font-display: swap;');
            expect(face(subset)).toContain(`font-weight: ${weight};`);
          });
        }

        for (const subset of SUBSETS) {
          test(`${subset} claims every character fontsource's does`, () => {
            const ours = new Set(codePoints(face(subset)));
            const wanted = codePoints(theirs(subset));

            expect(wanted.length).toBeGreaterThan(0);
            expect(
              wanted.filter(
                (c) => !ours.has(c) && !EXCEPTIONS[subset].includes(c),
              ),
            ).toEqual([]);
          });
        }

        test('leaves latin-ext unfetched for ASCII and Latin-1 text', () => {
          const ext = codePoints(face('latin-ext'));

          expect(ext.length).toBeGreaterThan(0);
          expect(ext.filter((c) => c <= 0xff)).toEqual([]);
        });
      });
    }
  }
});
