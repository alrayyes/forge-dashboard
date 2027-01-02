/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { renderMarkdown } from '#lib/ui/markdown.js';
import { readableNotes, scopeChips } from './changelog-readable';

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

describe('readableNotes edge cases', () => {
  const dep = (n: number) =>
    `* **deps:** bump ${n} ([#${n}](https://github.com/o/r/issues/${n}))`;

  test('keeps dependency entries under a BREAKING CHANGES heading', () => {
    const notes = [
      '### ⚠ BREAKING CHANGES',
      '',
      `${dep(1)} ${commit(sha('a'))}`,
      '  Migrate the config first.',
      dep(2),
    ].join('\n');
    expect(readableNotes(notes)).toBe(
      [
        '### ⚠ BREAKING CHANGES',
        '',
        dep(1),
        '  Migrate the config first.',
        dep(2),
      ].join('\n'),
    );
  });

  test('keeps a dependency line that says BREAKING, folds the rest', () => {
    const breaking = '* **deps:** bump x to 9 (BREAKING: drops node 18)';
    const out = readableNotes(
      ['### Chores', dep(1), breaking, dep(2)].join('\n'),
    );
    expect(out).toBe(
      ['### Chores', '* **deps:** 2 dependency updates', breaking].join('\n'),
    );
  });

  test("folds a dependency entry's continuation lines with it", () => {
    const out = readableNotes(
      [
        '### Chores',
        `${dep(1)} ${commit(sha('a'))}`,
        '  more detail on a second line',
        '  and a third',
        'closes [#9](https://github.com/o/r/issues/9)',
        dep(2),
        '* **api:** stays',
      ].join('\n'),
    );
    expect(out).toBe(
      [
        '### Chores',
        '* **deps:** 2 dependency updates',
        '* **api:** stays',
      ].join('\n'),
    );
  });

  test('leaves an entry with no scope, only stripping its hash', () => {
    expect(readableNotes(`* plain change ${commit(sha('a'))}`)).toBe(
      '* plain change',
    );
  });

  test('strips the hash from an ordered list entry', () => {
    expect(readableNotes(`1. first ${commit(sha('a'))}`)).toBe('1. first');
  });

  test('leaves an empty section alone', () => {
    const notes = '### A\n\n### B\n* **api:** x';
    expect(readableNotes(notes)).toBe(notes);
  });

  test('folds a section of only dependency lines next to the next heading', () => {
    expect(
      readableNotes(
        ['### A', dep(1), dep(2), '### B', '* **api:** x'].join('\n'),
      ),
    ).toBe(
      [
        '### A',
        '* **deps:** 2 dependency updates',
        '### B',
        '* **api:** x',
      ].join('\n'),
    );
  });
});

describe('scopeChips', () => {
  const chip = async (md: string) => scopeChips(await renderMarkdown(md));

  test('turns a bold scope into a chip', async () => {
    const html = await chip('* **web:** put Update beside it');
    expect(html).toContain('<span class="scope-chip">Web app</span>');
    expect(html).not.toContain('<strong>web:</strong>');
    expect(html).toContain('put Update beside it');
  });

  test('says known scopes in plain words', async () => {
    expect(await chip('* **api:** x')).toContain('>API</span>');
    expect(await chip('* **deps-dev:** x')).toContain('>Dependencies</span>');
    expect(await chip('* **some-thing:** x')).toContain('>Some thing</span>');
  });

  test('labels a slash scope word by word', async () => {
    expect(await chip('* **web/api:** x')).toContain(
      '<span class="scope-chip">Web app / API</span>',
    );
  });

  test('leaves an entry with no scope alone', async () => {
    const html = await chip('* just a change');
    expect(html).not.toContain('scope-chip');
    expect(html).toContain('just a change');
  });

  test('leaves bold text that is not a leading scope', async () => {
    expect(await chip('* so **bold:** here')).not.toContain('scope-chip');
  });

  test('never turns markup in a scope into a chip', async () => {
    const html = await chip('* **<b>x</b>:** hi');
    expect(html).not.toContain('scope-chip');
    expect(html).not.toContain('<b>');
  });
});
