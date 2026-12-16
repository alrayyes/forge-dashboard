/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PullRequestItem } from '#lib/data/wire.js';
import { CI_LABELS } from '#lib/features/rows/index.js';
import { rowState } from '#lib/row-state.js';
import { ciPillModel } from '#lib/ui/ci-pill-model.js';
import { mergeWaitChip, STILL_WAITING } from '#lib/wait-chip.js';
import {
  indexLegacy,
  replacementsFor,
  resolveSlug,
  USER_DOCS,
} from './docs-list';

// "Why can't I merge this?" names each reason by the words a row shows. The
// ones the server writes are pinned in internal/dashboard; these are the words
// the page draws itself. A wording change in the code fails here until the page
// says the same.
const SLUG = 'why-cant-i-merge-this';
const page = readFileSync(
  join(import.meta.dir, '..', '..', '..', '..', 'docs', `${SLUG}.md`),
  'utf8',
);
const headings = [...page.matchAll(/^### (.+)$/gm)].map((m) => m[1]);

const section = (heading: string) =>
  page.split(`### ${heading}`)[1].split('#')[0].replace(/\s+/g, ' ');

const row = (over: Record<string, unknown>) =>
  ({
    forge: 'forgejo',
    repo: 'o/r',
    number: 1,
    ci: 'success',
    mergeStatus: 'mergeable',
    baseBranch: 'main',
    ...over,
  }) as unknown as PullRequestItem;

describe('the Why can’t I merge this page', () => {
  test('is a page of the merge group', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('merge');
  });

  test('is one replacement of the old Pull request actions address', () => {
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('moves the old address to its replacements once all exist', () => {
    expect(resolveSlug('pull-request-actions')?.kind).toBe('moved');
    expect(indexLegacy().map((d) => d.slug)).not.toContain(
      'pull-request-actions',
    );
  });

  test('has a heading for the Behind chip, with the base branch named', () => {
    expect(rowState(row({ behind: true })).chipLabel).toBe('Behind main');
    expect(headings).toContain('Behind main');
  });

  test('has a heading for each chip word the row draws', () => {
    const conflict = rowState(
      row({ mergeStatus: 'conflicting', conflictConfirmed: true }),
    );
    const stopped = rowState(
      row({ autoMerge: { state: 'stopped', code: 'x', message: 'x' } }),
    );
    expect(headings).toContain(conflict.chipLabel ?? '');
    expect(headings).toContain(stopped.chipLabel ?? '');
  });

  test('has a heading for each wait the row words itself', () => {
    for (const wait of ['conflict-check', 'status-unknown', 'refresh'] as const)
      expect(headings).toContain(mergeWaitChip(wait).label);
  });

  test('has a heading for the CI word of a running pipeline and an approval', () => {
    expect(headings).toContain(CI_LABELS.pending);
    const approval = ciPillModel({
      cls: 'pending',
      glyph: '',
      word: 'Waiting for workflow approval',
      awaiting: true,
    });
    expect(headings).toContain(approval.word);
  });

  test('names the labels it tells you to press', () => {
    expect(page).toContain(`**${CI_LABELS.failure}**`);
    expect(page).toContain(`**${STILL_WAITING.label}**`);
  });

  test('gives the minute and a half to the conflict check, not to the unconfirmed one', () => {
    const check = section('Checking for conflicts');
    expect(check).toContain('about a minute and a half');
    const unconfirmed = section('Conflict not confirmed');
    expect(unconfirmed).not.toMatch(/minute|second/);
  });
});
