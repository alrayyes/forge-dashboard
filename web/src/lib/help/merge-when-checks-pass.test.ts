/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rowState } from '#lib/data/row-state.js';
import { CI_LABELS } from '#lib/features/rows/index.js';
import { autoMergeChip } from '#lib/wait-chip.js';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Merge when checks pass" names the chips and buttons by the words the app
// draws. A wording change in the code fails here until the page says the same.
const SLUG = 'merge-when-checks-pass';
const page = readFileSync(
  join(import.meta.dir, '..', '..', '..', '..', 'docs', `${SLUG}.md`),
  'utf8',
);

const waiting = (code: string) =>
  autoMergeChip({
    state: 'waiting',
    code,
    message: '',
    draft: false,
    forge: 'forgejo',
  })?.label ?? '';

describe('the Merge when checks pass page', () => {
  test('is a page of the merge group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('merge');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('names the waits an armed pull request shows', () => {
    for (const code of ['checks_pending', 'stacked', 'behind', 'rate_limited'])
      expect(page).toContain(`**${waiting(code)}**`);
  });

  test('names the Stopped chip and the Failed pill', () => {
    const stopped = rowState({
      forge: 'forgejo',
      repo: 'o/r',
      number: 1,
      ci: 'success',
      mergeStatus: 'mergeable',
      autoMerge: { state: 'stopped', code: 'x', message: 'x' },
    } as never);
    expect(page).toContain(`**${stopped.chipLabel}**`);
    expect(page).toContain(`**${CI_LABELS.failure}**`);
  });

  test('names the buttons and the note it points at', () => {
    const flat = page.replace(/\s+/g, ' ');
    for (const word of [
      'Auto-merge',
      'Update branch',
      'Merge',
      'Managed by Forge Dashboard',
    ])
      expect(flat).toContain(`**${word}**`);
  });

  test('says what the app needs to do a merge itself', () => {
    const flat = page.replace(/\s+/g, ' ');
    expect(flat).toContain('Forge Dashboard has to be running');
    expect(flat).toContain('token needs permission to merge');
  });

  test('says how long a forge-held merge is waited for', () => {
    expect(page.replace(/\s+/g, ' ')).toContain('five minutes');
  });
});
