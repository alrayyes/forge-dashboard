/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Delete the source branch" lists the outcomes the merge answer can carry and
// when a branch is skipped. The server's own list and the Merge button's
// request pin it.
const SLUG = 'delete-the-source-branch';
const root = join(import.meta.dir, '..', '..', '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const flat = read(`docs/${SLUG}.md`).replace(/\s+/g, ' ');

describe('the Delete the source branch page', () => {
  test('is a page of the merge group', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('merge');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('names every outcome the server sends', () => {
    const go = read('internal/dashboard/source.go');
    for (const outcome of ['deleted', 'skipped', 'failed']) {
      expect(go).toContain(`= "${outcome}"`);
      expect(flat).toContain(`**${outcome}**`);
    }
  });

  test('covers every reason a branch is skipped', () => {
    const go = read('internal/dashboard/source.go');
    const reasons = [...go.matchAll(/BranchSkipReason = "([a-z_]+)"/g)].map(
      (m) => m[1],
    );
    expect(reasons.sort()).toEqual([
      'default_branch',
      'fork',
      'in_use',
      'protected',
      'unsupported',
    ]);
    for (const phrase of [
      'another repository',
      "repository's default branch",
      'protects it',
      'another open pull request',
      "client can't delete branches",
    ]) {
      expect(flat).toContain(phrase);
    }
  });

  test('says Merge leaves the branch because the button never asks', () => {
    const request = read('web/src/lib/features/actions/merge-request.ts');
    expect(request).not.toMatch(/deleteBranch:/);
    expect(flat).toContain('leaves its source branch alone');
    expect(flat).toContain('`deleteBranch: true`');
  });
});
