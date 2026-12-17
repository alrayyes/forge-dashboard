/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openLinkCopy, resolveLinkCopy } from '../forge-copy';
import { replacementsFor, USER_DOCS } from './docs-list';

// "What a row offers" is the table of #5886 in words. The names it uses for
// the row's controls are the ones the row draws, so a renamed button fails
// here until the page follows.
const SLUG = 'what-a-row-offers';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

describe('the What a row offers page', () => {
  test('is a page of the merge group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('merge');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('names the two links by the words the row draws', () => {
    expect(flat).toContain(`**${resolveLinkCopy('github').text}**`);
    expect(flat).toContain(`**${openLinkCopy('github').text}**`);
  });

  test('names the two switches by the labels the row draws', () => {
    expect(
      source('web/src/lib/features/rows/AutoMergeButton.svelte'),
    ).toContain('label="Auto-merge"');
    expect(
      source('web/src/lib/features/rows/AutoUpdateButton.svelte'),
    ).toContain('label="Auto-update"');
    expect(flat).toContain('**Auto-merge**');
    expect(flat).toContain('**Auto-update**');
  });

  test('names Close as the row draws it', () => {
    expect(source('web/src/lib/features/rows/CloseButton.svelte')).toContain(
      'const label = "Close pull request"',
    );
  });

  test('names Update branch and Merge as the row draws them', () => {
    expect(
      source('web/src/lib/features/rows/UpdateBranchButton.svelte'),
    ).toContain('Update branch');
    expect(flat).toContain('**Update branch**');
    expect(flat).toContain('**Merge**');
  });
});
