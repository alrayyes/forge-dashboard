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

  expect(source).toContain("import('./milestone-dialog-mount.js')");
  expect(source).not.toMatch(
    /^import (?!type )[^;]*from '\.\/(MilestoneDialog\.svelte|milestone-dialog-mount\.js)'/m,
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

// A value import of the pipeline dialog, by its file or by name from the
// dialogs index.
const staticPipelineDialog =
  /^\s*import (?!type )(?:[^;]*from "#lib\/dialogs\/PipelineDialog\.svelte"|\s*\{(?:[^}]*,)?\s*PipelineDialog\b[^}]*\}\s*from "#lib\/dialogs\/index\.js")/m;

// Only the pages that list pull requests draw a checks pill, so only they have
// a pipeline dialog to fetch.
// https://github.com/alrayyes/forge-dashboard/issues/8706

test('the pipeline dialog is loaded by the pages that have it', () => {
  const source = readFileSync(
    join(import.meta.dir, 'lib/lazy-pipeline-dialog.svelte.ts'),
    'utf8',
  );
  const dashboard = readFileSync(
    join(import.meta.dir, 'lib/page/Dashboard.svelte'),
    'utf8',
  );

  expect(source).toContain("import('./dialogs/PipelineDialog.svelte')");
  expect(dashboard).not.toMatch(staticPipelineDialog);
});

// Branches opens the same dialog from its checks pills, and it's the page the
// app starts on.

test('the pipeline dialog is not in the first load of Branches', () => {
  const source = readFileSync(
    join(import.meta.dir, 'routes/(app)/+page.svelte'),
    'utf8',
  );

  expect(source).toContain('lazyPipelineDialog(');
  expect(source).not.toMatch(staticPipelineDialog);
});

// The logos of every package type are the largest script on a board, and only a
// row with a package draws one.
// https://github.com/alrayyes/forge-dashboard/issues/8706

test('the package logos are loaded when a pill is first drawn', () => {
  const source = readFileSync(
    join(import.meta.dir, 'lib/ui/package-marks-loaded.svelte.ts'),
    'utf8',
  );

  expect(source).toContain("import('../package-marks.js')");
  expect(source).not.toMatch(
    /^import (?!type )[^;]*from '\.\.\/package-marks\.js'/m,
  );
});

// Only the Releases page draws the releases board. It's prerendered there, so
// that page hands it to the dashboard rather than fetching it late.
// https://github.com/alrayyes/forge-dashboard/issues/8706

test('the releases board is loaded by the Releases page alone', () => {
  const read = (path: string) =>
    readFileSync(join(import.meta.dir, path), 'utf8');

  expect(read('lib/page/Dashboard.svelte')).not.toMatch(
    /^\s*import (?!type )[^;]*features\/releases\//m,
  );
  expect(read('routes/(app)/releases/+page.svelte')).toContain(
    'features/releases/index.js',
  );
});
