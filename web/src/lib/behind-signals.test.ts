/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  dropsBehindMerge,
  fixRequested,
  showsBehindPill,
  showsBehindStatus,
} from './behind-signals';

const behindRow = {
  outOfDate: true,
  onRow: true,
  conflictShown: false,
  settled: false,
  rowDrawsUpdateBranch: false,
  botRow: false,
  rebaseRequested: false,
  queued: false,
  blockSaysBehind: false,
};

describe('showsBehindPill', () => {
  test('the Behind the base branch block drops the pill, on a row and in the pop-up (#4655)', () => {
    expect(showsBehindPill({ ...behindRow, blockSaysBehind: true })).toBe(
      false,
    );
    expect(
      showsBehindPill({ ...behindRow, onRow: false, blockSaysBehind: true }),
    ).toBe(false);
  });

  test('a behind row with nothing else saying it draws the pill', () => {
    expect(showsBehindPill(behindRow)).toBe(true);
  });

  test('a requested rebase on the row drops the pill', () => {
    expect(showsBehindPill({ ...behindRow, rebaseRequested: true })).toBe(
      false,
    );
  });

  test('the pop-up keeps the pill while a rebase is requested', () => {
    expect(
      showsBehindPill({ ...behindRow, onRow: false, rebaseRequested: true }),
    ).toBe(true);
  });

  test('the pop-up drops the pill beside a confirmed conflict (#4531)', () => {
    expect(
      showsBehindPill({ ...behindRow, onRow: false, conflictShown: true }),
    ).toBe(false);
  });

  test('a rebase that timed out brings the pill back', () => {
    expect(showsBehindPill({ ...behindRow, rebaseRequested: false })).toBe(
      true,
    );
  });

  test('a row the server does not call out of date never draws it', () => {
    expect(showsBehindPill({ ...behindRow, outOfDate: false })).toBe(false);
  });

  test('a fix queued for the reset drops it from the row', () => {
    const queued = { ...behindRow, queued: true };
    expect(showsBehindPill(queued)).toBe(false);
    expect(showsBehindPill({ ...queued, onRow: false })).toBe(true);
  });

  test('a merged or closed row drops it, its pop-up does not', () => {
    expect(showsBehindPill({ ...behindRow, settled: true })).toBe(false);
    expect(showsBehindPill({ ...behindRow, settled: true, onRow: false })).toBe(
      true,
    );
  });

  test('a confirmed conflict or an Update branch on the row still drops it', () => {
    expect(showsBehindPill({ ...behindRow, conflictShown: true })).toBe(false);
    expect(showsBehindPill({ ...behindRow, rowDrawsUpdateBranch: true })).toBe(
      false,
    );
  });

  test('a bot row keeps the pill beside its Update branch button (#5430)', () => {
    expect(
      showsBehindPill({
        ...behindRow,
        botRow: true,
        rowDrawsUpdateBranch: true,
      }),
    ).toBe(true);
  });

  test('a bot row still drops it for a conflict or a requested rebase', () => {
    const bot = { ...behindRow, botRow: true, rowDrawsUpdateBranch: true };
    expect(showsBehindPill({ ...bot, conflictShown: true })).toBe(false);
    expect(showsBehindPill({ ...bot, rebaseRequested: true })).toBe(false);
  });

  test('a bot row still drops it when queued and when settled', () => {
    const bot = { ...behindRow, botRow: true, rowDrawsUpdateBranch: true };
    expect(showsBehindPill({ ...bot, queued: true })).toBe(false);
    expect(showsBehindPill({ ...bot, settled: true })).toBe(false);
  });
});

describe('showsBehindStatus', () => {
  test('a requested rebase on the row drops the behind message', () => {
    expect(showsBehindStatus('behind', true, true)).toBe(false);
  });

  test('without a request the message stays', () => {
    expect(showsBehindStatus('behind', false, true)).toBe(true);
  });

  test('the pop-up keeps the message', () => {
    expect(showsBehindStatus('behind', true, false)).toBe(true);
  });

  test('other statuses are never hidden by a request', () => {
    expect(showsBehindStatus('ci_pending', true, true)).toBe(true);
    expect(showsBehindStatus(undefined, true, true)).toBe(true);
  });
});

describe('fixRequested', () => {
  test('a bot rebase or an Update branch request counts', () => {
    expect(fixRequested(true, false)).toBe(true);
    expect(fixRequested(false, true)).toBe(true);
  });

  test('neither request is no request', () => {
    expect(fixRequested(false, false)).toBe(false);
  });
});

describe('dropsBehindMerge (#4532)', () => {
  test('a row waiting on its own update request drops the locked Merge', () => {
    expect(dropsBehindMerge('behind', true, true)).toBe(true);
  });

  test('the pop-up keeps the locked Merge', () => {
    expect(dropsBehindMerge('behind', true, false)).toBe(false);
  });

  test('a behind row with no request keeps it', () => {
    expect(dropsBehindMerge('behind', false, true)).toBe(false);
  });

  test('a conflict or draft keeps its locked Merge whatever was asked', () => {
    expect(dropsBehindMerge('conflict', true, true)).toBe(false);
    expect(dropsBehindMerge('draft', true, true)).toBe(false);
  });
});
