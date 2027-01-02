import { describe, expect, test } from 'bun:test';
import { MERGE_UNDER_WAY } from '#lib/data/auto-merge-adapter.js';
import type { LockInfo } from '#lib/data/lock-info.js';
import { prKey } from '#lib/data/pull-key.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createAutoMergeOffers } from './auto-merge-offers.js';

const pr = (...actions: string[]) =>
  ({
    forge: 'f',
    repo: 'o/n',
    number: 7,
    allowedActions: actions.map((action) => ({ action })),
  }) as unknown as PullRequestItem;

function offers(
  over: Partial<Parameters<typeof createAutoMergeOffers>[0]> = {},
) {
  return createAutoMergeOffers({
    enabling: {},
    cancelling: {},
    proactiveLock: () => null,
    isSettled: () => false,
    holderNote: () => 'The dashboard merges this.',
    enable: () => {},
    cancel: () => {},
    ...over,
  });
}

describe("the dialog's auto-merge switch", () => {
  test('is absent where the pull request allows neither change', () => {
    expect(offers().dialogOffer(pr(), undefined)).toBeNull();
  });

  test('is off where auto-merge can be enabled, on where it can be cancelled', () => {
    expect(offers().dialogOffer(pr('auto_merge'), undefined)?.on).toBe(false);
    expect(offers().dialogOffer(pr('cancel_auto_merge'), undefined)?.on).toBe(
      true,
    );
  });

  test('stays, unavailable and saying why, where enabling is locked', () => {
    const item = pr('auto_merge');
    const offer = offers({
      enabling: {
        [prKey(item)]: { phase: 'locked', reason: 'No permission.' },
      },
    }).dialogOffer(item, undefined);
    expect(offer?.unavailable).toBe('No permission.');
    expect(offer?.note).toBe('No permission.');
    expect(offer?.on).toBe(false);
  });

  test('says why while the forge cannot be asked', () => {
    const lock: LockInfo = { reason: 'The forge is unreachable.' };
    const offer = offers({ proactiveLock: () => lock }).dialogOffer(
      pr('auto_merge'),
      undefined,
    );
    expect(offer?.unavailable).toBe(lock.reason);
  });

  test('is absent once the pull request is settled', () => {
    expect(
      offers({ isSettled: () => true }).dialogOffer(
        pr('auto_merge'),
        undefined,
      ),
    ).toBeNull();
  });

  test('says who holds a merge this app runs', () => {
    const item = { ...pr('cancel_auto_merge'), autoMergeManager: 'dashboard' };
    expect(offers().dialogOffer(item as PullRequestItem, undefined)?.note).toBe(
      'The dashboard merges this.',
    );
  });

  test('is inert while the merge runs', () => {
    for (const action of ['auto_merge', 'cancel_auto_merge'])
      expect(
        offers().dialogOffer(pr(action), { phase: 'merging' })?.unavailable,
      ).toBe(MERGE_UNDER_WAY);
  });
});

describe('the dialog switch where the server lists no auto_merge', () => {
  test('is absent when only Merge and Close are listed', () => {
    expect(offers().dialogOffer(pr('merge', 'close'), undefined)).toBeNull();
  });
});
