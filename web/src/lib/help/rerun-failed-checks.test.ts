/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHECK_STATE_LABELS } from '#lib/data/pipeline-checks.js';
import { CI_LABELS } from '#lib/features/rows/index.js';
import { rerunAllLabel } from '#lib/rerun-all.js';
import { checkHint } from '#lib/run-log.js';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Rerun failed checks" names its buttons, pills and refusals by the words the
// app draws. A wording change in the code fails here until the page says the
// same.
const SLUG = 'rerun-failed-checks';
const root = join(import.meta.dir, '..', '..', '..', '..');
const page = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8');
const flat = page.replace(/\s+/g, ' ');
const said = (word: string) => expect(flat).toContain(`**${word}**`);

describe('the Rerun failed checks page', () => {
  test('is a page of the merge group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('merge');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('names the pill, the button and its count', () => {
    said(CI_LABELS.failure);
    said(rerunAllLabel(0));
    said(rerunAllLabel(2));
  });

  test('names the held button and Retry', () => {
    said('Rerun queued');
    said('Retry');
    expect(
      readFileSync(
        join(root, 'web/src/lib/features/main-branches/branch-rerun.ts'),
        'utf8',
      ),
    ).toContain("'Rerun queued'");
  });

  test('names the approval pill and the button that approves a run', () => {
    said('Waiting for workflow approval');
    said('Approve');
    said('Approve run');
    expect(
      readFileSync(
        join(root, 'web/src/lib/features/pipeline/ApproveRuns.svelte'),
        'utf8',
      ),
    ).toContain('Approve run');
  });

  test('quotes what the panel says of a run that did not start', () => {
    const hint = checkHint({
      status: 'completed',
      conclusion: 'startup_failure',
    } as never);
    expect(flat).toContain(`"${hint}"`);
    said(CHECK_STATE_LABELS.not_reported);
    const missing = checkHint({ notReported: true, name: 'build' } as never);
    expect(flat).toContain(`"${missing}"`);
  });

  test('quotes the refusal of a Forgejo with no rerun route', () => {
    const go = readFileSync(
      join(root, 'internal', 'forgejo', 'rerun.go'),
      'utf8',
    );
    const sentence = flat.match(/"(This Forgejo is older[^"]+)"/)?.[1];
    expect(sentence).toBeDefined();
    expect(go).toContain(sentence ?? '');
  });

  test('gives the ten minutes a queued rerun is held', () => {
    expect(flat).toContain('ten minutes');
  });
});
