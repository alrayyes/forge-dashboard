/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { replacementsFor, USER_DOCS } from './docs-list';

// "When a bot rebase is waiting" quotes what the row and the server say. Each
// quote is checked in the code that says it and on the page, so a change to
// either fails here until the other follows.
const SLUG = 'when-a-bot-rebase-is-waiting';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

const LABELS = 'web/src/lib/data/dependabot-action.ts';
const RENOVATE = 'web/src/lib/features/actions/renovate.ts';
const REQUESTS = 'web/src/lib/features/actions/server-requests.ts';
const STATE = 'web/src/lib/features/actions/row-state.ts';
const FEEDBACK = 'web/src/lib/feedback.ts';
const CHIP = 'web/src/lib/wait-chip.ts';
const BUTTON = 'web/src/lib/features/rows/DependabotButton.svelte';
const BOT = 'internal/dashboard/bot_request.go';
const COMMENTS = 'internal/dashboard/bot_pr.go';

// [what the quote is, the file that says it, the text in that file, the text
// on the page].
const QUOTES: [string, string, string, string][] = [
  [
    'the Dependabot rebase button',
    LABELS,
    "rebase: 'Dependabot: Rebase'",
    '`Dependabot: Rebase`',
  ],
  [
    'the Dependabot recreate button',
    LABELS,
    "recreate: 'Dependabot: Recreate'",
    '`Dependabot: Recreate`',
  ],
  [
    'the Renovate rebase button',
    RENOVATE,
    "label: 'Renovate: Rebase'",
    '`Renovate: Rebase`',
  ],
  [
    'the Dependabot rebase comment',
    COMMENTS,
    'DependabotRebaseComment   = "@dependabot rebase"',
    '`@dependabot rebase`',
  ],
  ['the wait chip', STATE, "'Rebase requested'", '`Rebase requested`'],
  ['the acknowledged chip', CHIP, '`${bot} got it`', '`Dependabot got it`'],
  ['the rebasing chip', FEEDBACK, "rebasing: 'Rebasing'", '`Rebasing`'],
  [
    'the Renovate cancel',
    RENOVATE,
    "label: 'Cancel Renovate rebase'",
    '`Cancel Renovate rebase`',
  ],
  [
    'the no-reply line',
    REQUESTS,
    "'No reply from Dependabot yet. The command may have been dropped or rate limited.'",
    '`No reply from Dependabot yet. The command may have been dropped or rate limited.`',
  ],
  ['the ask-again button', REQUESTS, "'Ask again'", '**Ask again**'],
  [
    'the recreate confirmation',
    BUTTON,
    'Confirm recreate?',
    '`Confirm recreate?`',
  ],
  [
    'the ten minute wait',
    BOT,
    'botQueuedWait = 10 * time.Minute',
    'After ten minutes',
  ],
  [
    'the two minute settle',
    BOT,
    'botRebasingWait = 2 * time.Minute',
    'two minutes after the push',
  ],
];

describe('the When a bot rebase is waiting page', () => {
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
    test(`the page says ${what}`, () => {
      expect(flat).toContain(onPage);
    });
  }
});
