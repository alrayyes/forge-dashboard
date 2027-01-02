/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEPENDABOT_ACTION_LABELS } from '#lib/data/dependabot-action.js';
import { rowState } from '#lib/data/row-state.js';
import { settledChip, waitChip } from '#lib/wait-chip.js';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Bring a branch up to date" names its chips and buttons by the words the app
// draws. A wording change in the code fails here until the page says the same.
const SLUG = 'bring-a-branch-up-to-date';
const root = join(import.meta.dir, '..', '..', '..', '..');
const page = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8');
const flat = page.replace(/\s+/g, ' ');
const said = (word: string) => expect(flat).toContain(`**${word}**`);
const code = (word: string) => expect(flat).toContain(`\`${word}\``);

const wait = (kind: 'update-branch' | 'bot-rebase', phase = 'working') =>
  waitChip({
    kind,
    phase: phase as 'working',
    bot: 'Renovate',
    sinceChangeMs: 0,
  }).label;

describe('the Bring a branch up to date page', () => {
  test('is a page of the merge group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('merge');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('names the chip of a behind row, with the base branch', () => {
    const behind = rowState({
      forge: 'forgejo',
      repo: 'o/r',
      number: 1,
      ci: 'success',
      mergeStatus: 'mergeable',
      baseBranch: 'main',
      behind: true,
    } as never);
    said(behind.chipLabel ?? '');
  });

  test('names the chips of an update and of a bot rebase', () => {
    said(wait('update-branch'));
    said(wait('bot-rebase'));
    said(wait('bot-rebase', 'rebasing'));
    said(settledChip('Branch updated.').label);
  });

  test('names the bot buttons', () => {
    code(DEPENDABOT_ACTION_LABELS.rebase);
    code(DEPENDABOT_ACTION_LABELS.recreate);
    code('Renovate: Rebase');
    said('Cancel Renovate rebase');
  });

  test('names the buttons it tells you to press', () => {
    said('Update branch');
    said('Retry');
    said('Waiting for update');
  });

  test('gives the minutes after which a request times out', () => {
    expect(flat).toContain('five minutes');
    expect(flat).toContain('ten minutes');
  });
});
