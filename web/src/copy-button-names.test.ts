import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Glob } from 'bun';

// A Copy button names what it copies, in its visible text, so the accessible
// name and the text agree and two buttons on a page never read the same. A
// bare "Copy" belongs only to an icon-only button.
describe('Copy buttons in the web source', () => {
  test('none reads as the bare word Copy', () => {
    const bare: string[] = [];
    for (const file of new Glob('**/*.{svelte,ts}').scanSync('web/src')) {
      if (/\.(test|spec)\.ts$/.test(file)) continue;
      const text = readFileSync(`web/src/${file}`, 'utf8');
      for (const match of text.matchAll(
        />\s*Copy\s*<|^\s*Copy\s*$|textContent = ["']Copy["']/gm,
      )) {
        const line = text.slice(0, match.index).split('\n').length;
        bare.push(`${file}:${line}`);
      }
    }
    expect(bare).toEqual([]);
  });
});
