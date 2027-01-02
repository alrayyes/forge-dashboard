/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  rebaseAllLabel,
  progressLabel as rebaseProgress,
} from '#lib/bot-rebase-all.js';
import { progressLabel, updateAllLabel } from '#lib/data/update-all.js';
import { rerunAllLabel, rerunProgressLabel } from '#lib/rerun-all.js';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Act on many pull requests" quotes the three bulk buttons, their progress
// text and the dialog groups. The labels come from the code that draws them.
const SLUG = 'act-on-many-pull-requests';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

describe('the Act on many pull requests page', () => {
  test('is a page of the merge group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('merge');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('names each button as the page draws it, with a count', () => {
    expect(flat).toContain(`**${updateAllLabel(0)}**`);
    expect(flat).toContain(`**${rebaseAllLabel(0)}**`);
    expect(flat).toContain(`**${rerunAllLabel(0)}**`);
    expect(flat).toContain(`**${updateAllLabel(4)}**`);
    expect(flat).toContain(`**${rebaseAllLabel(6)}**`);
  });

  test('names the progress each button shows', () => {
    expect(flat).toContain(`**${progressLabel(2, 4)}**`);
    expect(flat).toContain(`**${rebaseProgress(3, 6)}**`);
    expect(flat).toContain(`**${rerunProgressLabel(2, 3)}**`);
  });

  test('names the groups of the rerun and rebase dialogs', () => {
    const rerun = source(
      'web/src/lib/features/bulk-actions/RerunAllDialog.svelte',
    );
    const rebase = source(
      'web/src/lib/features/bulk-actions/RebaseAllDialog.svelte',
    );
    for (const words of ['Will rerun', "Can't rerun", 'Nothing to rerun']) {
      expect(rerun).toContain(words);
      expect(flat).toContain(`**${words}**`);
    }
    expect(rebase).toContain('Left out');
    expect(flat).toContain('**Left out**');
  });
});
