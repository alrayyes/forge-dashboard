/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Every row's milestone chip can open the milestone dialog, so a static import
// puts its code in the first load of each page that draws a row.
// https://github.com/alrayyes/forge-dashboard/issues/8706

test('the milestone dialog is loaded when first opened', () => {
  const source = readFileSync(
    join(import.meta.dir, 'lib/milestone-dialog.ts'),
    'utf8',
  );

  expect(source).toContain("import('./MilestoneDialog.svelte')");
  expect(source).not.toMatch(
    /^import (?!type )[^;]*from '\.\/MilestoneDialog\.svelte'/m,
  );
});

// Only the Pull requests and Bots pages have bulk buttons, and every page with a
// board draws `BulkDialogs`, so a static import puts the confirms in the first
// load of Issues too.
// https://github.com/alrayyes/forge-dashboard/issues/8830

test('the bulk confirms are loaded by the pages that have them', () => {
  const source = readFileSync(
    join(import.meta.dir, 'lib/features/bulk-actions/BulkDialogs.svelte'),
    'utf8',
  );

  expect(source).toContain('import("./bulk-confirms.js")');
  expect(source).not.toMatch(
    /^\s*import (?!type )[^;]*from "\.\/(RebaseAll|RerunAll|UpdateAll)Dialog\.svelte"/m,
  );
});
