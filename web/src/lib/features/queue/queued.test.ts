import { describe, expect, test } from 'bun:test';
import type { PullRequestItem, QueuedActionItem } from '#lib/data/wire.js';
import {
  queueableAction,
  queuedText,
  refreshResetTexts,
  resetsInText,
} from './queued.js';

const row = (behind: boolean, allowedActions: unknown[]) =>
  ({ behind, allowedActions }) as unknown as PullRequestItem;
const inMs = (ms: number) => new Date(Date.now() + ms).toISOString();
const queued = (status: string, message?: string) =>
  ({
    action: 'update_branch',
    status,
    message,
    runAt: 'soon',
  }) as unknown as QueuedActionItem;

describe('actions queued for a rate limit reset', () => {
  test('only a usable action on a pull request that is behind', () => {
    const offered = [
      { action: 'update_branch', blocked: { code: 'x' } },
      { action: 'bot_rebase' },
    ];
    expect(queueableAction(row(true, offered))).toBe('bot_rebase');
    expect(queueableAction(row(false, offered))).toBeNull();
    expect(queueableAction(row(true, [{ action: 'merge' }]))).toBeNull();
  });

  test('an action blocked only by the rate limit can still be queued', () => {
    const blocked = (code: string) =>
      row(true, [{ action: 'update_branch', blocked: { code } }]);
    expect(queueableAction(blocked('rate_limited'))).toBe('update_branch');
    expect(queueableAction(blocked('conflict'))).toBeNull();
  });

  test('a queued bot rebase reads without naming the bot', () => {
    expect(
      queuedText({ ...queued('queued'), action: 'bot_rebase' }),
    ).toStartWith('Bot rebase queued for ');
  });

  test('what each status says', () => {
    expect(queuedText(queued('queued'))).toBe('Update branch queued for soon');
    expect(queuedText(queued('done'))).toBe('Update branch done');
    expect(queuedText(queued('skipped'))).toBe(
      'Update branch skipped: it no longer applied',
    );
    expect(queuedText(queued('failed', 'no'))).toBe('Update branch failed: no');
  });

  test('minutes to the reset, rounded up and never negative', () => {
    expect(resetsInText(inMs(90_000))).toBe('Resets in 2m');
    expect(resetsInText(inMs(-90_000))).toBe('Resetting now');
  });
});

describe('refreshResetTexts', () => {
  test('words each countdown from its own run time', () => {
    const a = { dataset: { runAt: inMs(90_000) }, textContent: '' };
    const b = { dataset: { runAt: inMs(-5_000) }, textContent: '' };
    let asked = '';
    refreshResetTexts({
      querySelectorAll: (selector) => {
        asked = selector;

        return [a, b] as unknown as HTMLElement[];
      },
    });
    expect(asked).toBe('.queued-resets');
    expect(a.textContent).toBe('Resets in 2m');
    expect(b.textContent).toBe('Resetting now');
  });
});
