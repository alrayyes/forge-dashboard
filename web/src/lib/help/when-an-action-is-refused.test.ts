/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { replacementsFor, USER_DOCS } from './docs-list';

// "When an action is refused" quotes what a refused action says on the row.
// Each quote is checked in the code that says it and on the page, so a change
// to either fails here until the other follows.
const SLUG = 'when-an-action-is-refused';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

const ERROR = 'web/src/lib/action-error.ts';
const REFUSAL = 'internal/dashboard/action_refusal.go';
const LIMIT = 'web/src/lib/data/rate-limit.ts';
const RETRY = 'web/src/lib/features/actions/row-state.ts';

// [what the quote is, the file that says it, the text in that file, the text
// on the page].
const QUOTES: [string, string, string, string][] = [
  ['the merged label', ERROR, "merged: 'Merged'", '**Merged**'],
  ['the closed label', ERROR, "closed: 'Closed'", '**Closed**'],
  [
    'the already merged sentence',
    ERROR,
    "message: 'Already merged.'",
    '"Already merged. Nothing left to do."',
  ],
  [
    'the already closed sentence',
    ERROR,
    "message: 'Already closed.'",
    '"Already closed. Nothing left to do."',
  ],
  [
    'the tail of the settled message',
    ERROR,
    '`${outcome.message} Nothing left to do.`',
    'Nothing left to do."',
  ],
  [
    'the permission sentence',
    REFUSAL,
    'Missing permission — reconnect the account or check the App permissions in Settings.',
    'it tells you to reconnect the account or check the App permissions',
  ],
  [
    'the fixed permission sentence',
    LIMIT,
    "'Missing permission — reconnect the account or check the App permissions in Settings.'",
    'it tells you to reconnect the account or check the App permissions',
  ],
  [
    'the rate limit sentence',
    LIMIT,
    '`${head} Actions resume at ${formatTime(resetsAt)} (in ${minutesUntil(resetsAt, now)} min).`',
    'when actions resume, such as `Actions resume at 14:32 (in 12 min).`',
  ],
  [
    'the auto-merge refusal that passes',
    RETRY,
    "'checks_pending',",
    'while a check is still running',
  ],
  [
    'the auto-merge refusal while a merge runs',
    RETRY,
    "'not_mergeable',",
    'while a merge of the same pull request is under way',
  ],
  [
    'the forge error sentence',
    REFUSAL,
    '"The forge had a server error. " + retryAdvice',
    '"The forge had a server error. Try again in a moment."',
  ],
  [
    'the advice that sentence ends on',
    REFUSAL,
    'retryAdvice           = "Try again in a moment."',
    'Try again in a moment."',
  ],
  [
    'the no answer sentence',
    ERROR,
    `"Couldn't reach the server."`,
    '"Couldn\'t reach the server."',
  ],
  [
    'the sentence with no reason',
    ERROR,
    "'The forge refused this action and gave no reason.'",
    '"The forge refused this action and gave no reason."',
  ],
  [
    'the gateway sentence',
    ERROR,
    `"The forge didn't answer. Try again in a moment."`,
    "`The forge didn't answer. Try again in a moment.`",
  ],
];

describe('the When an action is refused page', () => {
  test('is a page of the fix group', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('fix');
  });

  test('is listed under the old address', () => {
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

  test('says a gateway answer is a 502, 503 or 504', () => {
    expect(flat).toContain('answered 502, 503 or 504');
  });

  test('the code treats those three as the gateway answer', () => {
    expect(source(ERROR)).toContain(
      'status === 502 || status === 503 || status === 504',
    );
  });
});
