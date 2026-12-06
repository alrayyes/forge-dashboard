import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { appHoldsAutoMerge, forgeHoldsArmed } from './auto-merge-adapter';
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
