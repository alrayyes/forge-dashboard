import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { REPOSITORY_PERMISSIONS } from './manual-steps';

// The on-screen steps and the help page list the same permissions (#5344).
describe('the permissions shown beside the by-hand form', () => {
  const doc = readFileSync('docs/set-the-github-app-permissions.md', 'utf8');
  const rows = [
    ...doc.matchAll(/^\| Repository, ([^|]+?)\s*\| ([^|]+?)\s*\|/gm),
  ];

  test('the help page has rows to compare with', () => {
    expect(rows.length).toBeGreaterThan(10);
  });

  test('every row of the help page is shown with its level', () => {
    const shown = REPOSITORY_PERMISSIONS.map((p) => [p.name, p.level]);
    expect(shown).toEqual(rows.map((r) => [r[1], r[2]]));
  });
});
