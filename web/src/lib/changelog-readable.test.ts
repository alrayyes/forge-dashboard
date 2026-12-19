/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readableNotes, scopeChips, scopeLabel } from './changelog-readable';
import { renderMarkdown } from './markdown';

const commit = (sha: string) =>
  `([${sha.slice(0, 7)}](https://github.com/o/r/commit/${sha}))`;
const sha = (c: string) => c.repeat(40);

describe('readableNotes', () => {
  test('drops the commit hash link and keeps the item number', () => {
    const out = readableNotes(
      `* **web:** put Update beside it ([#7967](https://github.com/o/r/issues/7967)) ${commit(sha('a'))}`,
    );
    expect(out).toBe(
      '* **web:** put Update beside it ([#7967](https://github.com/o/r/issues/7967))',
    );
  });

  test('keeps a link that is not a commit hash', () => {
    const line = '* **web:** see [docs](https://example.com/commit/abc) now';
    expect(readableNotes(line)).toBe(line);
  });

  test("collapses a section's dependency entries into one count", () => {
    const out = readableNotes(
      [
        '### Miscellaneous Chores',
        '',
        `* **deps:** bump a from 1 to 2 ([#1](https://github.com/o/r/issues/1)) ${commit(sha('b'))}`,
        `* **deps-dev:** bump b ([#2](https://github.com/o/r/issues/2)) ${commit(sha('c'))}`,
        '* **api:** keep this one ([#3](https://github.com/o/r/issues/3))',
        `* **deps:** bump c ([#4](https://github.com/o/r/issues/4)) ${commit(sha('d'))}`,
      ].join('\n'),
    );
    expect(out).toBe(
      [
        '### Miscellaneous Chores',
        '',
        '* **deps:** 3 dependency updates',
        '* **api:** keep this one ([#3](https://github.com/o/r/issues/3))',
      ].join('\n'),
    );
  });

  test('says "1 dependency update" for a single one', () => {
    expect(
      readableNotes('* **deps:** bump a to 2 ([#1](https://x.test/1))'),
    ).toBe('* **deps:** 1 dependency update');
  });

  test('counts each section on its own', () => {
    const out = readableNotes(
      [
        '### A',
        '* **deps:** x',
        '### B',
        '* **deps:** y',
        '* **deps:** z',
      ].join('\n'),
    );
    expect(out).toBe(
      [
        '### A',
        '* **deps:** 1 dependency update',
        '### B',
        '* **deps:** 2 dependency updates',
      ].join('\n'),
    );
  });

  test('leaves a deps entry inside a code fence alone', () => {
    const fenced = ['```', '* **deps:** x', '```'].join('\n');
    expect(readableNotes(fenced)).toBe(fenced);
  });
});

describe('scopeLabel', () => {
  test('uses plain words', () => {
    expect(scopeLabel('web')).toBe('Web app');
    expect(scopeLabel('api')).toBe('API');
    expect(scopeLabel('deps')).toBe('Dependencies');
    expect(scopeLabel('deps-dev')).toBe('Dependencies');
    expect(scopeLabel('some-thing')).toBe('Some thing');
  });
});

describe('scopeChips', () => {
  test('turns a bold scope into a chip', async () => {
    const html = scopeChips(
      await renderMarkdown('* **web:** put Update beside it'),
    );
    expect(html).toContain('<span class="scope-chip">Web app</span>');
    expect(html).not.toContain('<strong>web:</strong>');
    expect(html).toContain('put Update beside it');
  });

  test('leaves bold text that is not a leading scope', async () => {
    const html = scopeChips(await renderMarkdown('* so **bold:** here'));
    expect(html).not.toContain('scope-chip');
  });

  test('escapes nothing it did not build: an unknown scope stays text-safe', async () => {
    const html = scopeChips(await renderMarkdown('* **<b>x</b>:** hi'));
    expect(html).not.toContain('<span class="scope-chip"><');
  });
});
