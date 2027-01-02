/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { autoUpdateBadge, autoUpdateControl } from '#lib/data/auto-update.js';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Update branches automatically" quotes the pop-up switch and the row marker.
// The switch's words are read as text, so a rename fails here until the page
// says the same.
const SLUG = 'update-branches-automatically';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

describe('the Update branches automatically page', () => {
  test('is a page of the merge group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('merge');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('names the pop-up switch and its reset link', () => {
    const style = source('web/src/lib/features/actions/auto-update.ts');
    for (const words of ['Auto-update', "Use the repo's setting"]) {
      expect(style).toContain(words);
      expect(flat).toContain(words);
    }
  });

  test('names the row marker both ways', () => {
    const on = { enabled: true, source: 'pullRequest' } as never;
    const off = { enabled: false, source: 'pullRequest' } as never;
    expect(flat).toContain(`**${autoUpdateBadge(on)}**`);
    expect(flat).toContain(`**${autoUpdateBadge(off)}**`);
  });

  test('quotes the line the row prints', () => {
    const on = { enabled: true, source: 'autoMerge' } as never;
    expect(flat).toContain(`**${autoUpdateControl(on)?.rowReason}**`);
  });

  test('names the repository switches', () => {
    const section = source(
      'web/src/lib/features/settings/RepositoriesSection.svelte',
    );
    for (const label of ['Auto-update', 'Rebase bots']) {
      expect(section).toContain(label);
      expect(flat).toContain(`**${label}**`);
    }
  });
});
