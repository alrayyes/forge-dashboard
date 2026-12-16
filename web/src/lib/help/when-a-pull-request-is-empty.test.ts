/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { replacementsFor, USER_DOCS } from './docs-list';

// "When a pull request is empty" quotes the two lines the server sets for an
// empty pull request and the ten minutes it keeps the first. Each is checked
// in the code that says it and on the page.
const SLUG = 'when-a-pull-request-is-empty';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

const CANCEL = 'internal/dashboard/auto_merge_cancel.go';
const STATUS = 'internal/dashboard/auto_merge_status.go';

// [what the quote is, the file that says it, the text in that file, the text
// on the page].
const QUOTES: [string, string, string, string][] = [
  [
    'the line after a cancel',
    CANCEL,
    'Auto-merge was cancelled: there is nothing left to merge.',
    '`Auto-merge was cancelled: there is nothing left to merge.`',
  ],
  [
    'the line before the cancel lands',
    STATUS,
    'Auto-merge stopped: nothing left to merge.',
    '`Auto-merge stopped: nothing left to merge.`',
  ],
  [
    'the ten minutes the cancel is shown',
    STATUS,
    'const autoMergedKeep = 10 * time.Minute',
    'for ten minutes',
  ],
  [
    'the forge turning its own auto-merge off',
    CANCEL,
    'case forgeMergesArmed(pr.Forge):',
    'turns that off on the forge',
  ],
  [
    'the app dropping its own record',
    CANCEL,
    'cfg.store.CancelAutoMerge(',
    'drops its own record',
  ],
  [
    'a pull request that is not empty left alone',
    CANCEL,
    'if !pr.Empty {',
    "A pull request that isn't empty is never touched",
  ],
];

describe('the When a pull request is empty page', () => {
  test('is a page of the fix group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('fix');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  for (const [what, file, inCode] of QUOTES) {
    test(`the code says ${what}`, () => {
      expect(source(file)).toContain(inCode);
    });
  }

  for (const [what, , , onPage] of QUOTES) {
    test(`the page says ${what}`, () => {
      expect(flat).toContain(onPage);
    });
  }
});
