import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  appHoldsAutoMerge,
  armedToggleTitle,
  forgeHoldsArmed,
  ifMerging,
  MERGE_UNDER_WAY,
} from './auto-merge-adapter';
import { registerForgeCapabilities, resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';

beforeEach(teachShippedForges);

afterEach(resetForgeCapabilities);

describe('who holds an armed auto-merge', () => {
  test('the app holds it where the capability says so', () => {
    expect(appHoldsAutoMerge('forgejo')).toBe(true);
    expect(appHoldsAutoMerge('github')).toBe(false);
    expect(appHoldsAutoMerge('nowhere')).toBe(false);
  });

  test('a forge whose manager is unknown or not understood is not the app', () => {
    registerForgeCapabilities([
      { forge: 'odd', capabilities: { autoMergeManager: 'unknown' } },
      { forge: 'newer', capabilities: { autoMergeManager: 'x' as 'app' } },
    ]);
    expect(appHoldsAutoMerge('odd')).toBe(false);
    expect(appHoldsAutoMerge('newer')).toBe(false);
  });

  test('a merge the forge holds is cancelled on the forge only where the app manages auto-merge', () => {
    expect(
      forgeHoldsArmed({
        autoMergeManager: 'dashboard',
        autoMergeHeldBy: 'forge',
      }),
    ).toBe(true);
    expect(
      forgeHoldsArmed({
        autoMergeManager: 'dashboard',
        autoMergeHeldBy: 'dashboard',
      }),
    ).toBe(false);
    expect(
      forgeHoldsArmed({ autoMergeManager: 'forge', autoMergeHeldBy: 'forge' }),
    ).toBe(false);
  });

  test('an unknown manager is never read as the app managing it', () => {
    expect(forgeHoldsArmed({ autoMergeHeldBy: 'forge' })).toBe(false);
  });
});

describe("the pressed toggle's title", () => {
  const held = {
    forge: 'forgejo',
    autoMergeManager: 'dashboard',
    autoMergeHeldBy: 'forge',
  } as const;
  const cancels = 'Cancels the merge scheduled on Forgejo.';

  test('a merge the forge holds keeps the wait reason', () => {
    expect(armedToggleTitle(held, 'Waiting for CI.')).toBe(
      `Waiting for CI. ${cancels}`,
    );
  });

  test('either one stands alone, and neither is no title', () => {
    const mine = { ...held, autoMergeHeldBy: 'dashboard' };
    expect(armedToggleTitle(mine, 'Waiting for CI.')).toBe('Waiting for CI.');
    expect(armedToggleTitle(held, undefined)).toBe(cancels);
    expect(armedToggleTitle(mine, undefined)).toBeUndefined();
  });
});

describe('while the row merges', () => {
  test('an offer gains the reason only in the merging phase', () => {
    const offer = { on: true, busy: false };
    expect(ifMerging(offer, { phase: 'merging' })).toEqual({
      ...offer,
      unavailable: MERGE_UNDER_WAY,
    });
    expect(ifMerging(offer, { phase: 'idle' })).toBe(offer);
    expect(ifMerging(null, { phase: 'merging' })).toBeNull();
  });
});
