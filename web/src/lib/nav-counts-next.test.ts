/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { MainBranch } from './main-branches';
import type { NavCounts, ServerCounts } from './nav-counts.svelte';
import { nextNavCounts } from './nav-counts-next';

// A later snapshot that carries no countsByKind says nothing about them, so the
// counts already known stay and the links already drawn stay drawn. Only the
// server's first refresh running (null) makes them unknown again.
// https://github.com/alrayyes/forge-dashboard/issues/4318

// One part of the server's counts, as the contract has it.
const count = (total: number, failed = 0) => ({
  total,
  failed,
  running: 0,
  queued: 0,
  passed: 0,
  cancelled: 0,
  noChecks: 0,
  awaitingApproval: 0,
  behindBase: 0,
  inConflict: 0,
});

const raw: ServerCounts = {
  regular: count(3, 1),
  issues: { total: 5 },
  release: count(1),
  dependency: count(2),
  leakedSecrets: 0,
};

const known: NavCounts = {
  branches: { total: 4, failed: 0 },
  pullRequests: { total: 3, failed: 1 },
  issues: { total: 5, failed: 0 },
  releases: { total: 1, failed: 0 },
  bots: { total: 2, failed: 0 },
};

const failedRow = {
  forge: 'github',
  fullName: 'a/b',
  status: 'failed',
} as MainBranch;

describe('nextNavCounts', () => {
  // #8875: the bell's count is the server's, carried like the other parts.
  const needsYou = { total: 7, urgent: 4, unread: [] };

  test('a snapshot with what needs the account carries it', () => {
    const next = nextNavCounts(null, { ...raw, needsYou }, true, [], null);
    expect(next?.needsYou).toEqual(needsYou);
  });

  // The server leaves it out until it has read every list once.
  test('a snapshot without it keeps what was known', () => {
    const next = nextNavCounts({ ...known, needsYou }, raw, true, [], null);
    expect(next?.needsYou).toEqual(needsYou);
  });

  test('a snapshot with counts replaces what was known', () => {
    const older: NavCounts = {
      ...known,
      pullRequests: { total: 9, failed: 9 },
    };
    const next = nextNavCounts(older, raw, true, [], null);
    expect(next?.pullRequests).toEqual(count(3, 1));
    expect(next?.issues).toEqual({ total: 5, failed: 0 });
  });

  test('Branches is counted from the snapshot rows when the page gave none', () => {
    const next = nextNavCounts(null, raw, true, [failedRow], null);
    expect(next?.branches.total).toBe(1);
    expect(next?.branches.failed).toBe(1);
  });

  // #8321: the key comes with the snapshot, so it appears and clears with it.
  test('the snapshot leaked-secret count rides on Branches', () => {
    const next = nextNavCounts(
      null,
      { ...raw, leakedSecrets: 2 },
      true,
      [],
      null,
    );
    expect(next?.branches.leakedSecrets).toBe(2);
  });

  test('a snapshot with none leaves no key on Branches', () => {
    const before = nextNavCounts(
      null,
      { ...raw, leakedSecrets: 2 },
      true,
      [],
      null,
    );
    const next = nextNavCounts(before, raw, true, [], null);
    expect(next?.branches.leakedSecrets).toBeUndefined();
  });

  test('the page count keeps the snapshot leaked-secret count', () => {
    const next = nextNavCounts(null, { ...raw, leakedSecrets: 1 }, true, [], {
      total: 7,
      failed: 0,
    });
    expect(next?.branches).toEqual({ total: 7, failed: 0, leakedSecrets: 1 });
  });

  test('a snapshot without countsByKind keeps the known counts', () => {
    expect(nextNavCounts(known, undefined, true, [], null)).toBe(known);
  });

  test('counts not yet known stay unknown without countsByKind', () => {
    expect(nextNavCounts(null, undefined, true, [], null)).toBeNull();
  });

  test('the first refresh running makes known counts unknown', () => {
    expect(nextNavCounts(known, null, true, [], null)).toBeNull();
  });

  test('a count that went to zero is known as zero, not kept', () => {
    const next = nextNavCounts(
      known,
      { ...raw, dependency: count(0) },
      true,
      [],
      null,
    );
    expect(next?.bots.total).toBe(0);
  });

  test('the Branches page count wins over the snapshot rows', () => {
    const page = { total: 9, failed: 2 };
    expect(nextNavCounts(null, raw, true, [], page)?.branches).toBe(page);
  });

  test('every field comes from its own source, not another field or the old counts', () => {
    const older: NavCounts = {
      branches: { total: 40, failed: 4 },
      pullRequests: { total: 41, failed: 5 },
      issues: { total: 42, failed: 6 },
      releases: { total: 43, failed: 7 },
      bots: { total: 44, failed: 8 },
    };
    const incoming: ServerCounts = {
      regular: count(1),
      issues: { total: 2 },
      release: count(3),
      dependency: count(4),
      leakedSecrets: 0,
    };
    const next = nextNavCounts(older, incoming, true, [failedRow], null);
    expect(next?.branches.total).toBe(1);
    expect(next?.branches.failed).toBe(1);
    expect(next?.pullRequests).toEqual(count(1));
    expect(next?.issues).toEqual({ total: 2, failed: 0 });
    expect(next?.releases).toEqual(count(3));
    expect(next?.bots).toEqual(count(4));
    const page = { total: 45, failed: 9 };
    expect(
      nextNavCounts(older, incoming, true, [failedRow], page)?.branches,
    ).toBe(page);
  });

  test('the first refresh running makes counts unknown even when the snapshot carries them', () => {
    expect(nextNavCounts(known, raw, false, [], null)).toBeNull();
    expect(nextNavCounts(null, raw, false, [], null)).toBeNull();
  });

  test('the first refresh running wins over a snapshot without countsByKind', () => {
    expect(nextNavCounts(known, undefined, false, [], null)).toBeNull();
  });

  test('a snapshot with no flag counts as past the first refresh', () => {
    expect(nextNavCounts(null, raw, undefined, [], null)).not.toBeNull();
    expect(nextNavCounts(null, raw, null, [], null)).not.toBeNull();
  });
});

// The open milestones (#8441), a number with no parts. The server leaves it out
// while it has none to give, and then none is drawn.
describe('nextNavCounts and milestones', () => {
  test('takes the open milestone count', () => {
    const next = nextNavCounts(
      null,
      { ...raw, milestones: { total: 4 } },
      true,
      [],
      null,
    );
    expect(next?.milestones).toEqual({ total: 4, failed: 0 });
  });

  test('has none when the server gives none', () => {
    const next = nextNavCounts(null, raw, true, [], null);
    expect(next?.milestones).toBeUndefined();
  });
});
