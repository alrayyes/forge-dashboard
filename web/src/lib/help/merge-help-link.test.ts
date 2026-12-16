/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { anchor } from './anchor';
import { mergeHelpLink } from './merge-help-link';

const page = readFileSync(
  join(
    import.meta.dir,
    '..',
    '..',
    '..',
    '..',
    'docs',
    'why-cant-i-merge-this.md',
  ),
  'utf8',
);
const anchors = [...page.matchAll(/^### (.+)$/gm)].map((m) => anchor(m[1]));

describe('mergeHelpLink', () => {
  const linked = [
    'blocked_by_forge',
    'ci_failing',
    'run_cancelled',
    'draft',
  ] as const;

  for (const reason of linked) {
    test(`${reason} opens a heading that exists`, () => {
      const link = mergeHelpLink(reason);
      expect(link?.href.startsWith('/help/why-cant-i-merge-this#')).toBe(true);
      expect(anchors).toContain(link?.href.split('#')[1] ?? '');
    });
  }

  for (const reason of [
    'behind',
    'conflict',
    'conflict_unconfirmed',
    'approval',
    'stacked',
    'something_new',
    undefined,
  ]) {
    test(`${reason} has no link`, () => {
      expect(mergeHelpLink(reason)).toBeNull();
    });
  }

  test('the label names the reason', () => {
    expect(mergeHelpLink('draft')?.label).toBe('Help: Draft pull request');
  });
});

// A row builds this link, so it must not pull in the Markdown renderer that
// docs.ts loads: the changelog page relies on that renderer being a chunk of
// its own.
describe('merge-help-link imports', () => {
  test('stay clear of the renderer', () => {
    const source = readFileSync(
      join(import.meta.dir, 'merge-help-link.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/from '\.\/docs|markdown/);
  });
});
