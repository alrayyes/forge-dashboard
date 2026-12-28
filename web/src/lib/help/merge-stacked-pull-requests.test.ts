/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoMergeChip } from '#lib/wait-chip.js';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Merge stacked pull requests" quotes the group header, the chip and the
// refusal a stacked row carries. The Svelte lines and the server's sentence are read as
// text, so a wording change in either fails here until the page says the same.
const SLUG = 'merge-stacked-pull-requests';
const root = join(import.meta.dir, '..', '..', '..', '..');
const page = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8');
const flat = page.replace(/\s+/g, ' ');
const source = (path: string) => readFileSync(join(root, path), 'utf8');

describe('the Merge stacked pull requests page', () => {
  test('is a page of the merge group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('merge');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('names the group by its size', () => {
    expect(source('web/src/lib/features/rows/StackGroup.svelte')).toContain(
      'Stack of {header.size}',
    );
    expect(flat).toContain('**Stack of 3**');
  });

  test('says Auto-merge is out on a child', () => {
    const go = source('internal/dashboard/allowed_actions.go');
    expect(go).toContain('Auto-merge is unavailable until then.');
    expect(flat).toContain('**Auto-merge** is unavailable until then');
  });

  test('quotes the refusal Merge shows on a child', () => {
    const go = source('internal/dashboard/allowed_actions.go');
    expect(go).toContain('"Stacked on "+parent+". Merge that one first."');
    expect(flat).toContain('`Stacked on #11. Merge that one first.`');
  });

  test('names the wait of an armed child', () => {
    const chip = autoMergeChip({
      state: 'waiting',
      code: 'stacked',
      message: '',
      draft: false,
      forge: 'forgejo',
    });
    expect(flat).toContain(`**${chip?.label}**`);
    expect(flat).toContain(chip?.detail.toLowerCase() ?? '?');
  });
});
