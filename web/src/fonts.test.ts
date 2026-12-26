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

const layout = read('routes/+layout.svelte');
const faces = read('fonts.css').match(/@font-face\s*\{[^}]*\}/g) ?? [];

describe('the app fonts', () => {
  test('the root layout loads them from fonts.css alone', () => {
    expect(layout).toContain('../fonts.css');
    expect(layout).not.toContain('@fontsource/ibm-plex');
  });

  for (const [family, weights] of Object.entries(FAMILIES)) {
    const ranges: Record<string, string> = JSON.parse(
      readFileSync(
        Bun.resolveSync(
          `@fontsource/ibm-plex-${family}/unicode.json`,
          import.meta.dir,
        ),
        'utf8',
      ),
    );
    for (const weight of weights) {
      for (const subset of SUBSETS) {
        test(`${family} ${weight} ${subset} is fetched only for its characters`, () => {
          const file = `ibm-plex-${family}/files/ibm-plex-${family}-${subset}-${weight}-normal.woff2`;
          const face = faces.find((f) => f.includes(file));
          const range = face?.match(/unicode-range:([^;]*);/)?.[1];
          expect(range?.replace(/\s/g, '').toUpperCase()).toBe(
            ranges[subset].toUpperCase(),
          );
          expect(face).toContain('font-display: swap;');
          expect(face).toContain(`font-weight: ${weight};`);
        });
      }
    }
  }
});
