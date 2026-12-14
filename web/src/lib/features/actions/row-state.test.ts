import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { resetForgeCapabilities } from '#lib/forges.js';
import { teachShippedForges } from '#lib/forges-fixture.js';
import {
  actionRef,
  botLineInfo,
  botRequestOf,
  cancelAutoMergeLabel,
  detailsContext,
  lockOf,
  queuedBotLabel,
  readOnlyBecauseRateLimited,
  rebaseRequestedIn,
  retryFor,
  splitArmKey,
  waiting,
} from './row-state.js';

const item = { forge: 'github', repo: 'o/r', number: 3 } as PullRequestItem;

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

describe('what a row action says about itself', () => {
  test('its reference and copy context', () => {
    expect(actionRef(item)).toEqual({
      key: 'github:o/r#3',
      repo: 'o/r',
      number: 3,
    });
    expect(detailsContext(item, 'merge:x').action).toBe('merge');
    expect(detailsContext(item, 'dependabot:x', 'recreate')).toMatchObject({
      action: 'recreate',
      forge: 'github',
      repo: 'o/r',
      number: 3,
      state: { forge: 'github', repo: 'o/r', number: 3 },
    });
  });

  test('its lock, and whether waiting can lift it', () => {
    expect(lockOf({ phase: 'idle', code: 'permission' })).toEqual({
      reason: '',
      code: 'permission',
    });
    const retry = () => {};
    expect(retryFor('rate_limited', retry)).toBeUndefined();
    expect(retryFor('permission', retry)).toBeUndefined();
    expect(retryFor('upstream', retry)).toBe(retry);
  });

  test('a spent or unreachable forge is read-only', () => {
    expect(
      readOnlyBecauseRateLimited({ reason: 'x', code: 'rate_limited' }),
    ).toBe(true);
    expect(
      readOnlyBecauseRateLimited({ reason: 'x', code: 'permission' }),
    ).toBe(false);
  });

  test('a confirm key splits at its first colon', () => {
    expect(splitArmKey('close:github:o/r#3')).toEqual([
      'close',
      'github:o/r#3',
    ]);
  });

  test('the bot line and the pending label', () => {
    expect(botLineInfo('Renovate')).toEqual({
      bot: 'Renovate',
      trigger: 'label',
    });
    expect(botLineInfo('Dependabot', true)).toEqual({
      bot: 'Dependabot',
      trigger: 'comment',
      acknowledged: true,
    });
    expect(queuedBotLabel(true)).toBe('Rebase requested');
    expect(queuedBotLabel(false)).toBe('Recreate requested');
  });

  test("only the asked bot's request is synced", () => {
    const request = { bot: 'renovate' };
    const of = botRequestOf('renovate', (pk) => `${pk}:k`);
    expect(of({ ...item, botRequest: request } as PullRequestItem)).toEqual({
      key: 'github:o/r#3:k',
      request,
    } as never);
    expect(of(item)).toBeUndefined();
    expect(
      of({ ...item, botRequest: { bot: 'dependabot' } } as PullRequestItem),
    ).toBeUndefined();
  });

  test('cancelling says where the merge is scheduled', () => {
    const held = {
      ...item,
      forge: 'forgejo',
      autoMergeManager: 'dashboard',
      autoMergeHeldBy: 'forge',
    } as PullRequestItem;
    expect(cancelAutoMergeLabel(held, true)).toBe('Cancelling auto-merge');
    expect(cancelAutoMergeLabel(item, false)).toBe('Cancel auto-merge');
    expect(cancelAutoMergeLabel(held, false)).toStartWith(
      'Cancel auto-merge scheduled on ',
    );
  });

  test('a bot is waited on while queued or rebasing', () => {
    expect(waiting({ phase: 'queued' })).toBe(true);
    expect(waiting({ phase: 'rebasing' })).toBe(true);
    expect(waiting({ phase: 'idle' })).toBe(false);
    expect(waiting(undefined)).toBe(false);
  });
});

describe('rebaseRequestedIn', () => {
  const key = 'github:o/r#3';
  const ask = (
    dependabot: Record<string, { phase: string }>,
    renovate: Record<string, { phase: string }>,
  ) => rebaseRequestedIn(dependabot as never, renovate as never)(item);

  test('is true while a Dependabot rebase is queued or running', () => {
    expect(ask({ [`${key}:rebase`]: { phase: 'queued' } }, {})).toBe(true);
    expect(ask({ [`${key}:rebase`]: { phase: 'rebasing' } }, {})).toBe(true);
  });

  test('is true while a Renovate rebase is queued or running', () => {
    expect(ask({}, { [key]: { phase: 'queued' } })).toBe(true);
    expect(ask({}, { [key]: { phase: 'rebasing' } })).toBe(true);
  });

  test('is false once done, for another row, or for another action', () => {
    expect(ask({ [`${key}:rebase`]: { phase: 'done' } }, {})).toBe(false);
    expect(ask({ [`${key}:recreate`]: { phase: 'queued' } }, {})).toBe(false);
    expect(ask({}, { 'github:o/r#9': { phase: 'queued' } })).toBe(false);
    expect(ask({}, {})).toBe(false);
  });
});
