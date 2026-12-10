import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { Glob } from 'bun';

// A bare "Copy" as markup text, or as a whole string, template or textContent
// value, which is what a script-built button sets.
const BARE_COPY =
  />\s*Copy\s*<|^\s*Copy\s*$|(["'`])Copy\1|(?:textContent|innerText)\s*=\s*(["'`])Copy\2/gm;

function bareCopyLines(text: string): number[] {
  return [...text.matchAll(BARE_COPY)].map(
    (match) => text.slice(0, match.index).split('\n').length,
  );
}

// A Copy button names what it copies, in its visible text, so the accessible
// name and the text agree and two buttons on a page never read the same. A
// bare "Copy" belongs only to an icon-only button.
describe('Copy buttons in the web source', () => {
  test('the scan catches each way of writing a bare Copy', () => {
    expect(bareCopyLines('<button>Copy</button>')).toEqual([1]);
    expect(bareCopyLines("a\nconst x = 'Copy';")).toEqual([2]);
    expect(bareCopyLines('const x = "Copy";')).toEqual([1]);
    expect(bareCopyLines('const x = `Copy`;')).toEqual([1]);
    expect(bareCopyLines('b.textContent = `Copy`;')).toEqual([1]);
    expect(bareCopyLines("b.innerText = 'Copy';")).toEqual([1]);
    expect(bareCopyLines("label('Copy error'); 'Copied'")).toEqual([]);
  });

  test('none reads as the bare word Copy', () => {
    const bare: string[] = [];
    for (const file of new Glob('**/*.{svelte,ts}').scanSync('web/src')) {
      if (/\.(test|spec)\.ts$/.test(file)) continue;
      const text = readFileSync(`web/src/${file}`, 'utf8');
      for (const line of bareCopyLines(text)) bare.push(`${file}:${line}`);
    }
    expect(bare).toEqual([]);
  });
});
