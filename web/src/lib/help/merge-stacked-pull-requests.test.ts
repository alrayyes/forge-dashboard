/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoMergeChip } from '#lib/wait-chip.js';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Merge stacked pull requests" quotes the chip, the note and the refusal a
// stacked row shows. The Svelte lines and the server's sentence are read as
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

  test('names the chip by its place in the stack', () => {
    expect(source('web/src/lib/features/rows/StackLines.svelte')).toContain(
      'Stack {item.stack.position} of {item.stack.size}',
    );
    expect(flat).toContain('**Stack 2 of 3**');
  });

  test('says the dependency once, in the Merge note, not in a second line', () => {
    const lines = source('web/src/lib/features/rows/StackLines.svelte');
    expect(lines).not.toContain('Depends on');
    expect(lines).not.toContain('stack-note');
    const go = source('internal/dashboard/allowed_actions.go');
    expect(go).toContain(
      'this pull request is retargeted. Auto-merge is unavailable until then.',
    );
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
