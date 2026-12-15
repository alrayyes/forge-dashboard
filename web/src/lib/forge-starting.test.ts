/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  chipClass,
  chipLabel,
  healthFacts,
  healthSentence,
  isOutage,
  isQuietRestart,
  isStartupGap,
  isUnreachable,
  liveFacts,
  needsChip,
  QUIET_RESTART_MS,
  quietRestart,
  rowsAgeSince,
  type StartingHealth,
  splitStaleRows,
  staleNote,
} from './forge-starting';

const base = { forge: 'github', reachable: false };
const starting = { ...base, starting: true };

describe('forge-starting', () => {
  test('a forge that has not been asked yet is starting up, never unreachable', () => {
    expect(chipLabel('GitHub', starting)).toBe('GitHub starting up');
    expect(healthSentence('GitHub', starting)).toBe('GitHub starting up');
    expect(isOutage(starting)).toBe(false);
  });

  test('a forge whose fetch failed is still unreachable', () => {
    expect(chipLabel('GitHub', base)).toBe('GitHub unreachable');
    expect(healthSentence('GitHub', base)).toBe('GitHub unreachable');
    expect(isOutage(base)).toBe(true);
  });

  test('a failed full refresh with newer reads is not called unreachable', () => {
    const partial = {
      ...base,
      errorKind: 'unknown',
      staleSince: '2026-10-22T11:00:00Z',
      freshestReadAt: '2026-10-22T11:30:00Z',
    };
    expect(chipLabel('GitHub', partial)).toBe('GitHub full refresh failed');
    expect(healthSentence('GitHub', partial)).toBe(
      'GitHub full refresh failed',
    );
    expect(
      chipLabel('GitHub', { ...partial, freshestReadAt: partial.staleSince }),
    ).toBe('GitHub unreachable');
  });

  test('a reachable forge is reachable', () => {
    const ok = { forge: 'github', reachable: true };
    expect(chipLabel('GitHub', ok)).toBe('GitHub reachable');
    expect(isOutage(ok)).toBe(false);
  });

  test('the stale note says the app is starting up while no fetch has answered', () => {
    expect(staleNote(starting, 'a minute ago')).toBe(
      'Starting up, showing data from a minute ago',
    );
    expect(staleNote(base, 'a minute ago')).toBeNull();
    expect(staleNote({ ...base, staleSince: 'x' }, 'a minute ago')).toBe(
      'Showing data from a minute ago',
    );
  });
});

describe('isStartupGap', () => {
  const failed = { ...base, errorKind: 'unreachable' };

  test('a forge that has not answered right after a restart is starting up, not down', () => {
    expect(isStartupGap(failed, true)).toBe(true);
    expect(isStartupGap(base, true)).toBe(true);
    expect(isStartupGap({ ...base, errorKind: 'upstream_error' }, true)).toBe(
      true,
    );
  });

  test('the same failure once the server has been up a while is an outage', () => {
    expect(isStartupGap(failed, false)).toBe(false);
    expect(isStartupGap(failed, undefined)).toBe(false);
  });

  test('a bad token or instance URL is never a start-up gap', () => {
    expect(isStartupGap({ ...base, errorKind: 'unauthorized' }, true)).toBe(
      false,
    );
    expect(isStartupGap({ ...base, errorKind: 'not_found' }, true)).toBe(false);
  });

  test('a reachable forge and one already marked starting are not outages to reword', () => {
    expect(isStartupGap({ forge: 'github', reachable: true }, true)).toBe(
      false,
    );
    expect(isStartupGap(starting, true)).toBe(false);
  });
});

describe('chipClass', () => {
  test('names the state so style and wording stay together', () => {
    expect(chipClass(starting)).toBe('forge-health starting');
    expect(chipClass(base)).toBe('forge-health unreachable');
    expect(chipClass({ forge: 'github', reachable: true })).toBe(
      'forge-health',
    );
  });
});

describe('splitStaleRows', () => {
  test('rows of a starting forge are apart from rows of an outage', () => {
    const rows = [
      { forge: 'github', n: 1 },
      { forge: 'forgejo', n: 2 },
    ];
    const forges = [starting, { forge: 'forgejo', reachable: false }];
    const { starting: s, outage } = splitStaleRows(rows, forges);
    expect(s.map((r) => r.n)).toEqual([1]);
    expect(outage.map((r) => r.n)).toEqual([2]);
  });
});

describe('isUnreachable', () => {
  test('only an entry that says so', () => {
    expect(isUnreachable({ reachable: false })).toBe(true);
    expect(isUnreachable({ reachable: true })).toBe(false);
    expect(isUnreachable({})).toBe(false);
  });

  test('is the one rule the outage check follows', () => {
    expect(isOutage({ forge: 'github', reachable: true })).toBe(false);
    expect(isOutage({ forge: 'github', reachable: false })).toBe(true);
    expect(
      isOutage({ forge: 'github', reachable: false, starting: true }),
    ).toBe(false);
  });
});

describe('needsChip', () => {
  test('a healthy reachable forge draws no chip', () => {
    expect(needsChip({ forge: 'github', reachable: true }, false)).toBe(false);
  });

  test('starting, stale and rate limited forges keep their chip', () => {
    expect(
      needsChip({ forge: 'github', reachable: true, starting: true }, false),
    ).toBe(true);
    expect(
      needsChip(
        {
          forge: 'github',
          reachable: true,
          staleSince: '2030-01-01T00:00:00Z',
        },
        false,
      ),
    ).toBe(true);
    expect(needsChip({ forge: 'github', reachable: true }, true)).toBe(true);
  });
});

describe('needsChip for an outage (#3719)', () => {
  test('an unreachable forge draws no chip: the banner says it once', () => {
    expect(needsChip({ forge: 'github', reachable: false }, false)).toBe(false);
    expect(
      needsChip(
        {
          forge: 'github',
          reachable: false,
          staleSince: '2030-01-01T00:00:00Z',
        },
        false,
      ),
    ).toBe(false);
  });

  test('a start-up gap still draws its chip', () => {
    expect(
      needsChip({ forge: 'github', reachable: false, starting: true }, false),
    ).toBe(true);
  });

  test('an unreachable forge that is also rate limited keeps its chip: no unreachable banner covers it', () => {
    expect(needsChip({ forge: 'github', reachable: false }, true)).toBe(true);
  });
});

describe('a slow forge (#4998)', () => {
  const slow = { forge: 'github', reachable: true, cause: 'slow' as const };

  test('is worded slow to answer in the chip and the spoken sentence', () => {
    expect(chipLabel('GitHub', slow)).toBe('GitHub slow to answer');
    expect(healthSentence('GitHub', slow)).toBe('GitHub slow to answer');
  });

  test('draws a chip of its own class, though it is reachable', () => {
    expect(needsChip(slow, false)).toBe(true);
    expect(chipClass(slow)).toBe('forge-health slow');
    expect(isOutage(slow)).toBe(false);
  });

  const readAt = '2026-01-02T03:04:05Z';

  // The server says when the held rows were read (#5023).
  test('says how old the held rows are', () => {
    const held = { ...slow, rowsReadAt: readAt };
    expect(rowsAgeSince(held)).toBe(readAt);
    expect(staleNote(held, '3m ago')).toBe(
      'Slow to answer, showing data from 3m ago',
    );
  });

  test('has no age to word without rowsReadAt', () => {
    expect(rowsAgeSince(slow)).toBeUndefined();
  });

  test('other states age their rows from staleSince', () => {
    const down = { forge: 'github', reachable: false, staleSince: readAt };
    expect(rowsAgeSince(down)).toBe(readAt);
    expect(rowsAgeSince({ ...down, starting: true })).toBe(readAt);
  });
});

describe('a restart with fresh saved rows (#5995)', () => {
  const now = Date.parse('2026-12-05T22:00:00Z');
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const saved = (ms: number) => ({
    ...starting,
    cause: 'starting' as const,
    staleSince: ago(ms),
  });

  test('rows younger than the threshold are a quiet restart', () => {
    expect(isQuietRestart(saved(60_000), now)).toBe(true);
    expect(isQuietRestart(saved(QUIET_RESTART_MS - 1), now)).toBe(true);
  });

  test('rows at or past the threshold keep the starting up wording', () => {
    expect(isQuietRestart(saved(QUIET_RESTART_MS), now)).toBe(false);
    expect(isQuietRestart(saved(48 * 60_000), now)).toBe(false);
  });

  test('without a saved age nothing says the rows are fresh', () => {
    expect(isQuietRestart(starting, now)).toBe(false);
  });

  test('a forge that is not starting is never a quiet restart', () => {
    const outage = { ...base, errorKind: 'unreachable', staleSince: ago(1000) };
    expect(isQuietRestart(outage, now)).toBe(false);
    expect(
      isQuietRestart(
        { forge: 'github', reachable: true, staleSince: ago(1) },
        now,
      ),
    ).toBe(false);
  });

  test('a quiet forge reads as an ordinary reachable one', () => {
    const [quiet] = quietRestart([saved(60_000)], now);
    expect<unknown>(quiet).toEqual({ forge: 'github', reachable: true });
    expect(needsChip(quiet, false)).toBe(false);
    expect(staleNote(quiet, '1m ago')).toBeNull();
  });

  test('only the quiet forges change, and old or failed ones stay as sent', () => {
    const old = { ...saved(48 * 60_000), forge: 'forgejo' };
    const out = quietRestart([saved(60_000), old], now);
    expect(out[0].starting).toBeUndefined();
    expect(out[1]).toBe(old);
  });

  test('an absent list stays empty', () => {
    expect(quietRestart(undefined, now)).toEqual([]);
  });

  test('rows of a quiet forge are in neither list of stale rows', () => {
    const rows = [
      { forge: 'github', n: 1 },
      { forge: 'forgejo', n: 2 },
    ];
    const forges = [saved(60_000), { forge: 'forgejo', reachable: false }];
    const split = splitStaleRows(rows, forges, now);
    expect(split.starting).toEqual([]);
    expect(split.outage.map((r) => r.n)).toEqual([2]);
  });
});

test('a rate-limited forge is chipped as rate limited, not unreachable (#6344)', () => {
  const limited = { ...base, errorKind: 'rate_limited' };
  expect(chipLabel('GitHub', limited)).toBe('GitHub rate limited');
  expect(healthSentence('GitHub', limited)).toBe('GitHub rate limited');
});

// What the live region and the main branches page are given is marked the same
// way the store marks the banner's (#6823).
describe('healthFacts', () => {
  const read = '2026-12-10T22:15:20Z';
  const forge = {
    forge: 'github',
    reachable: false,
    errorKind: 'unreachable',
    staleSince: read,
    freshestReadAt: read,
  };

  test('marks a read just before the snapshot and words it as a failed refresh', () => {
    const [f] = healthFacts([forge], '2026-12-10T22:15:30Z');
    expect((f as StartingHealth).freshRead).toBe(true);
    expect(healthSentence('GitHub', f)).toBe('GitHub full refresh failed');
  });

  test('leaves an older read as unreachable', () => {
    const [f] = healthFacts([forge], '2026-12-10T22:17:00Z');
    expect(healthSentence('GitHub', f)).toBe('GitHub unreachable');
  });
  // The quiet half of the contract (#6925): a restart whose saved rows are
  // young reads as an ordinary forge, whatever else marks it.
  describe('a quiet restart', () => {
    const now = Date.parse('2026-12-10T22:15:30Z');
    const quiet = {
      forge: 'github',
      reachable: false,
      starting: true,
      cause: 'starting' as const,
      staleSince: '2026-12-10T22:14:30Z',
    };

    test('is read as an ordinary reachable forge', () => {
      const [f] = healthFacts([quiet], '2026-12-10T22:15:30Z', now);
      expect<unknown>(f).toEqual({ forge: 'github', reachable: true });
      expect(healthSentence('GitHub', f)).toBe('GitHub reachable');
    });

    test('stays quiet when a fresh read marks it too', () => {
      const [f] = healthFacts(
        [{ ...quiet, freshestReadAt: '2026-12-10T22:15:20Z' }],
        '2026-12-10T22:15:30Z',
        now,
      );
      expect(f.reachable).toBe(true);
      expect(f.starting).toBeUndefined();
      expect(healthSentence('GitHub', f)).toBe('GitHub reachable');
    });

    test('rows past the threshold still say starting up', () => {
      const old = { ...quiet, staleSince: '2026-12-10T22:00:00Z' };
      const [f] = healthFacts([old], '2026-12-10T22:15:30Z', now);
      expect(healthSentence('GitHub', f)).toBe('GitHub starting up');
    });
  });
});

describe('liveFacts', () => {
  const down = { forge: 'github', reachable: false, errorKind: 'unreachable' };

  test('marks an outage a startup gap while the server has just restarted', () => {
    const [f] = liveFacts({ forges: [down], recentlyStarted: true });
    expect(f?.startupGap).toBe(true);
  });

  test('marks nothing once the restart is old', () => {
    const [f] = liveFacts({ forges: [down], recentlyStarted: false });
    expect(f?.startupGap).toBe(false);
  });

  test('never marks a rejected token', () => {
    const bad = { ...down, errorKind: 'unauthorized' };
    const [f] = liveFacts({ forges: [bad], recentlyStarted: true });
    expect(f?.startupGap).toBe(false);
  });

  test('a quiet restart is read before marking, so it is no gap', () => {
    const quiet = {
      forge: 'github',
      reachable: false,
      starting: true,
      errorKind: 'unreachable',
      staleSince: '2026-12-10T22:15:25Z',
    };
    const [f] = liveFacts({
      forges: [quiet],
      generatedAt: '2026-12-10T22:15:30Z',
      recentlyStarted: true,
    });
    expect(f?.startupGap).toBe(false);
  });
});
