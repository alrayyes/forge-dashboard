import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkHelpDocs } from './check-help-docs.ts';

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function repo(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'help-docs-'));
  roots.push(root);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), body);
  }
  return root;
}

const lists = { listed: ['a'], excluded: ['dev.md', 'adr/'] };
const good = { 'docs/a.md': '# A', 'docs/dev.md': '', 'docs/adr/1.md': '' };

describe('check-help-docs', () => {
  test('passes when every file is on one list', () => {
    expect(checkHelpDocs(repo(good), lists)).toEqual([]);
  });

  test('fails on a new doc that is on neither list', () => {
    const root = repo({ ...good, 'docs/new.md': '' });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/new.md is on neither list',
    ]);
  });

  test('fails on a listed or excluded entry that is gone', () => {
    const root = repo({ 'docs/adr/1.md': '' });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/a.md is listed but missing',
      'docs/dev.md is excluded but missing',
    ]);
  });

  test('fails on a file that is on both lists', () => {
    const root = repo(good);
    expect(
      checkHelpDocs(root, {
        listed: ['a'],
        excluded: ['a.md', 'dev.md', 'adr/'],
      }),
    ).toEqual(['docs/a.md is on both lists']);
  });

  // Help ships no images yet, so one would show as bare alt text.
  test('fails on an image in a listed doc', () => {
    const root = repo({ ...good, 'docs/a.md': '![x](screenshots/x.png)' });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/a.md has an image, which Help cannot show yet',
    ]);
  });

  // An unshipped doc renders as plain text, so the link points nowhere (#7438).
  test('fails on a link to a doc Help does not ship', () => {
    const root = repo({
      ...good,
      'docs/a.md': 'See [Dev](dev.md#x) and [the design](../ARCHITECTURE.md).',
    });
    expect(checkHelpDocs(root, lists)).toEqual([
      'docs/a.md links to dev.md, which Help does not ship: reword the sentence or drop the link',
      'docs/a.md links to ../ARCHITECTURE.md, which Help does not ship: reword the sentence or drop the link',
    ]);
  });

  test('passes on a link to a shipped doc, a web page or an anchor', () => {
    const root = repo({
      ...good,
      'docs/a.md': '[me](a.md#top) [it](./a.md) [web](https://x.test/y.md) [h](#z)',
    });
    expect(checkHelpDocs(root, lists)).toEqual([]);
  });

  test('ignores a link written inside a code fence or inline code', () => {
    const root = repo({
      ...good,
      'docs/a.md': '`[x](dev.md)`\n\n```md\n[x](dev.md)\n```\n',
    });
    expect(checkHelpDocs(root, lists)).toEqual([]);
  });

  test('passes on a link that is allowed by name', () => {
    const root = repo({ ...good, 'docs/a.md': '[Dev](dev.md)' });
    expect(
      checkHelpDocs(root, { ...lists, allowedLinks: ['a.md -> dev.md'] }),
    ).toEqual([]);
  });

  test('passes on this repository', () => {
    expect(checkHelpDocs(path.join(import.meta.dir, '..'))).toEqual([]);
  });
});
