/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { replacementsFor, USER_DOCS } from './docs-list';

// "When a run is held or doesn't start" quotes what the board and the
// pipeline panel say. Each quote is checked in the code that says it and on
// the page, so a change to either fails here until the other follows.
const SLUG = 'when-a-run-is-held-or-doesnt-start';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

const CHIPS = 'web/src/lib/features/rows/row-chips.ts';
const APPROVE = 'web/src/lib/features/pipeline/ApproveRuns.svelte';
const CHECKS = 'web/src/lib/pipeline-checks.ts';
const LOG = 'web/src/lib/run-log.ts';
const ALLOWED = 'internal/dashboard/allowed_actions.go';
const AUTO = 'internal/dashboard/auto_merge_status.go';

// [what the quote is, the file that says it, the text in that file, the text
// on the page].
const QUOTES: [string, string, string, string][] = [
  [
    'the CI pill for a held run',
    CHIPS,
    "'Waiting for workflow approval'",
    '`Waiting for workflow approval`',
  ],
  ['the confirm button', APPROVE, 'Yes, approve run', '**Yes, approve run**'],
  ['the button that steps back', APPROVE, 'Not now', '**Not now**'],
  [
    'the locked Merge button',
    ALLOWED,
    'Workflow runs are waiting for approval',
    '`Workflow runs are waiting for approval`',
  ],
  [
    'the auto-merge status line',
    AUTO,
    'Auto-merge is waiting for workflow approval.',
    '`Auto-merge is waiting for workflow approval.`',
  ],
  [
    'the held workflow row',
    CHECKS,
    "awaiting_approval: 'Waiting for approval'",
    '**Waiting for approval**',
  ],
  [
    'the line for a run that did not start',
    LOG,
    '"The workflow didn\'t start, so it ran no jobs."',
    "`The workflow didn't start, so it ran no jobs.`",
  ],
  [
    'the row for a check that never reported',
    CHECKS,
    "not_reported: 'Not reported'",
    '**Not reported**',
  ],
  [
    'the line for a required check that never reported',
    LOG,
    "`Required check ${check.name ?? ''} hasn't reported.`",
    "`Required check {name} hasn't reported.`",
  ],
];

describe("the When a run is held or doesn't start page", () => {
  test('is a page of the fix group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('fix');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  for (const [what, file, inCode] of QUOTES) {
    test(`the code says ${what}`, () => {
      expect(source(file)).toContain(inCode);
    });
  }

  for (const [what, , , onPage] of QUOTES) {
    test(`the page quotes ${what}`, () => {
      expect(flat).toContain(onPage);
    });
  }

  test('the server leaves a held-only failure out of the Failing count', () => {
    expect(source('internal/dashboard/quick_filters.go')).toContain(
      'pr.CI == CIFailure && !pr.FailingOnlyForApproval',
    );
  });
});
