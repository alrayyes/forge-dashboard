/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { replacementsFor, USER_DOCS } from './docs-list';

// "Queue an update for the rate limit" quotes the words a row shows and the
// times the server waits. Each is read from the code that draws or sets it, so
// a change fails here until the page says the same.
const SLUG = 'queue-an-update-for-the-rate-limit';
const root = join(import.meta.dir, '..', '..', '..', '..');
const flat = readFileSync(join(root, 'docs', `${SLUG}.md`), 'utf8').replace(
  /\s+/g,
  ' ',
);
const source = (path: string) => readFileSync(join(root, path), 'utf8');

describe('the Queue an update for the rate limit page', () => {
  test('is a page of the fix group, listed under the old address', () => {
    expect(USER_DOCS.find((d) => d.slug === SLUG)?.group).toBe('fix');
    expect(
      replacementsFor('pull-request-actions').map((d) => d.slug),
    ).toContain(SLUG);
  });

  test('names the offer in the code the way the page words it', () => {
    expect(source('web/src/lib/features/actions/queue-offers.ts')).toContain(
      '`Queue ${page.verbs[action]} for ',
    );
  });

  test('queues an update with the verb "update"', () => {
    expect(source('web/src/lib/features/queue/queued.ts')).toContain(
      "update_branch: 'update'",
    );
  });

  test('queues a bot rebase with the verb "rebase"', () => {
    expect(source('web/src/lib/features/queue/queued.ts')).toContain(
      "bot_rebase: 'rebase'",
    );
  });

  test('quotes the update offer', () => {
    expect(flat).toContain('**Queue update for 14:32**');
  });

  test('quotes the rebase offer', () => {
    expect(flat).toContain('**Queue rebase for 14:32**');
  });

  test('quotes the row chip the code draws', () => {
    expect(source('web/src/lib/wait-chip.ts')).toContain(
      'label: `Queued · ${input.time}`',
    );
  });

  test('says the row shows that chip', () => {
    expect(flat).toContain('The row shows **Queued · 14:32**');
  });

  test('quotes the notice sentence the code announces', () => {
    expect(source('web/src/lib/features/queue/queued.ts')).toContain(
      '`${QUEUE_LABELS[q.action]} queued for ',
    );
  });

  test('says the notice reads that sentence', () => {
    expect(flat).toContain('**Update branch queued for 14:32**');
  });

  test('quotes the countdown the code draws', () => {
    expect(source('web/src/lib/features/queue/queued.ts')).toContain(
      '`Resets in ${minutes}m`',
    );
  });

  test('says the countdown reads that way', () => {
    expect(flat).toContain('**Resets in 8m**');
  });

  test('quotes the dialog cancel the code offers on an armed row', () => {
    expect(
      source('web/src/lib/features/details/board-footer-cells.ts'),
    ).toContain('`Cancel queued ${page.verbs[q.action]}`');
  });

  test('names that dialog cancel', () => {
    expect(flat).toContain(
      '**Cancel queued update** in the pull request dialog',
    );
  });

  test('retries an unreachable forge on the runner interval', () => {
    expect(source('internal/dashboard/queued_runner.go')).toContain(
      'queuedUnreachableRetry  = 5 * time.Minute',
    );
  });

  test('says it retries every five minutes', () => {
    expect(flat).toContain('every five minutes');
  });

  test('gives up after the runner limit', () => {
    expect(source('internal/dashboard/queued_runner.go')).toContain(
      'queuedUnreachableGiveUp = time.Hour',
    );
  });

  test('says it gives up after an hour', () => {
    expect(flat).toContain('An hour after it came due');
  });

  test('keeps a finished outcome for the runner period', () => {
    expect(source('internal/dashboard/queued_runner.go')).toContain(
      'queuedFinishedKeep = 24 * time.Hour',
    );
  });

  test('says it keeps the outcome for 24 hours', () => {
    expect(flat).toContain('kept for 24 hours');
  });

  test('queues only the idempotent actions', () => {
    expect(source('internal/dashboard/queued_action.go')).toContain(
      'case ActionUpdateBranch, ActionDependabotRebase, ActionRenovateRebase:',
    );
  });

  test('says Merge, Close and Cancel run cannot be queued', () => {
    expect(flat).toContain("can't queue Merge, Close or Cancel run");
  });
});
