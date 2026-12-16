/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { anchor } from './docs';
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
