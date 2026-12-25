/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';
import {
  DEFAULT_FILTER,
  type MainBranch,
  offeredForges,
} from './main-branches';

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

// A forge pill that only repeats "All" with a smaller count means nothing, so
// the Forge group offers a forge only while the rows show more than one.

const row = (forge: string, status = 'passed') =>
  ({
    forge,
    status,
    fullName: `o/${forge}`,
    branch: 'main',
  }) as unknown as MainBranch;

describe('offeredForges', () => {
  test('offers only All when the rows come from one forge', () => {
    const rows = [row('github', 'failed'), row('github')];
    const offered = offeredForges(rows, {
      ...DEFAULT_FILTER,
      status: 'failed',
    });
    expect([...offered]).toEqual(['all']);
  });

  test('offers each forge while the rows come from more than one', () => {
    const rows = [row('github'), row('forgejo')];
    expect(new Set(offeredForges(rows, DEFAULT_FILTER))).toEqual(
      new Set(['all', 'github', 'forgejo']),
    );
  });

  // The one forge is then shown in place of All (#8585).
  test('offers the one forge the rows are on when the board has two', () => {
    const rows = [row('github'), row('forgejo', 'failed')];
    const offered = offeredForges(rows, {
      ...DEFAULT_FILTER,
      status: 'failed',
    });
    expect([...offered]).toEqual(['all', 'forgejo']);
  });

  test('keeps the picked forge, so it can be cleared', () => {
    const rows = [row('github')];
    const offered = offeredForges(rows, { ...DEFAULT_FILTER, forge: 'github' });
    expect(offered.has('github')).toBe(true);
  });
});
