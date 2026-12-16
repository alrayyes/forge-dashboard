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

  test('names the buttons the row draws', () => {
    const offers = source('web/src/lib/features/actions/queue-offers.ts');
    expect(offers).toContain('`Queue ${page.verbs[action]} for ');
    const verbs = source('web/src/lib/features/queue/queued.ts');
    expect(verbs).toContain("update_branch: 'update'");
    expect(verbs).toContain("bot_rebase: 'rebase'");
    expect(flat).toContain('**Queue update for 14:32**');
    expect(flat).toContain('**Queue rebase for 14:32**');
  });

  test('quotes the queued line and its countdown', () => {
    const queued = source('web/src/lib/features/queue/queued.ts');
    expect(queued).toContain('`${QUEUE_LABELS[q.action]} queued for ');
    expect(queued).toContain("update_branch: 'Update branch'");
    expect(queued).toContain('`Resets in ${minutes}m`');
    expect(flat).toContain('**Update branch queued for 14:32**');
    expect(flat).toContain('**Resets in 8m**');
  });

  test('says the retry and give-up times the runner uses', () => {
    const runner = source('internal/dashboard/queued_runner.go');
    expect(runner).toContain('queuedUnreachableRetry  = 5 * time.Minute');
    expect(runner).toContain('queuedUnreachableGiveUp = time.Hour');
    expect(runner).toContain('queuedFinishedKeep = 24 * time.Hour');
    expect(flat).toContain('every five minutes');
    expect(flat).toContain('An hour after it came due');
    expect(flat).toContain('kept for 24 hours');
  });

  test('says which actions cannot be queued', () => {
    const queueable = source('internal/dashboard/queued_action.go');
    expect(queueable).toContain(
      'case ActionUpdateBranch, ActionDependabotRebase, ActionRenovateRebase:',
    );
    expect(flat).toContain("can't queue Merge, Close or Cancel run");
  });
});
