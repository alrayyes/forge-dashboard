/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { registerForgeCapabilities, resetForgeCapabilities } from './forges.js';
import { liveStatus, lowBudgetText, updatedText } from './live-control.js';

const NOW = Date.parse('2026-11-13T10:00:00Z');
const ago = (s: number) => new Date(NOW - s * 1000).toISOString();

describe('updatedText', () => {
  test('counts seconds, then minutes, hours and days', () => {
    expect(updatedText(ago(12), NOW)).toBe('updated 12s ago');
    expect(updatedText(ago(125), NOW)).toBe('updated 2m ago');
    expect(updatedText(ago(3 * 3600), NOW)).toBe('updated 3h ago');
    expect(updatedText(ago(2 * 86400), NOW)).toBe('updated 2d ago');
  });

  test('never reads negative when the clock is a little behind', () => {
    expect(updatedText(ago(-3), NOW)).toBe('updated 0s ago');
  });

  test('says nothing for no time or the zero time', () => {
    expect(updatedText(null, NOW)).toBe('');
    expect(updatedText('0001-01-01T00:00:00Z', NOW)).toBe('');
  });

  test('moves only when the snapshot time does, so a failed refresh stands still', () => {
    const t = ago(30);
    expect(updatedText(t, NOW + 5000)).toBe('updated 35s ago');
    // The same generatedAt later is just the clock; a new one resets it.
    expect(updatedText(ago(0), NOW + 5000)).toBe('updated 5s ago');
  });
});

describe('liveStatus with a forge cause (#4998)', () => {
  const fresh = {};
  const slow = { cause: 'slow' as const };
  const starting = { cause: 'starting' as const };

  test('is Live only while no forge has a cause', () => {
    expect(liveStatus(false, [])).toBe('Live');
    expect(liveStatus(false, [fresh, fresh])).toBe('Live');
    expect(liveStatus(false, [fresh, slow])).toBe('Slow to answer');
    expect(liveStatus(false, [starting])).toBe('Starting up');
  });

  test('a start-up outranks a slow forge, whichever is listed first', () => {
    expect(liveStatus(false, [slow, starting])).toBe('Starting up');
    expect(liveStatus(false, [starting, slow])).toBe('Starting up');
  });

  test('Paused wins: it is what the user asked for', () => {
    expect(liveStatus(true, [slow])).toBe('Paused');
  });
});

describe('liveStatus without a forge cause', () => {
  test('reads Live or Paused', () => {
    expect(liveStatus(false)).toBe('Live');
    expect(liveStatus(true)).toBe('Paused');
  });
});

describe('liveStatus when nothing arrives', () => {
  test('says Not updating over a forge cause', () => {
    expect(liveStatus(false, [{ cause: 'slow' }], true)).toBe('Not updating');
  });

  test('lets Paused win', () => {
    expect(liveStatus(true, [], true)).toBe('Paused');
  });
});

describe('liveStatus names a forge fault (#6350)', () => {
  beforeEach(() =>
    registerForgeCapabilities([
      { forge: 'github', capabilities: { label: 'GitHub' } },
      { forge: 'forgejo', capabilities: { label: 'Forgejo' } },
    ]),
  );
  afterEach(() => resetForgeCapabilities());
  const down = (forge: string, errorKind: string) => ({
    forge,
    reachable: false,
    errorKind,
  });

  test('a rejected token names the forge and says so', () => {
    expect(liveStatus(false, [down('github', 'unauthorized')])).toBe(
      'GitHub: token rejected',
    );
  });

  test('a wrong URL names the forge and says so', () => {
    expect(liveStatus(false, [down('forgejo', 'not_found')])).toBe(
      'Forgejo: wrong URL',
    );
  });

  test('a rate limit is never called unreachable', () => {
    expect(liveStatus(false, [down('github', 'rate_limited')])).toBe(
      'GitHub: budget spent',
    );
  });

  test('a forge that answered with a 5xx is degraded, not unreachable', () => {
    expect(liveStatus(false, [down('github', 'upstream_error')])).toBe(
      'GitHub: degraded',
    );
  });

  test('a forge nothing reaches says not reachable', () => {
    expect(liveStatus(false, [down('github', 'unreachable')])).toBe(
      'GitHub: not reachable',
    );
  });

  test('the worst condition wins, with +N for the other forges', () => {
    expect(
      liveStatus(false, [
        down('forgejo', 'unreachable'),
        down('github', 'unauthorized'),
      ]),
    ).toBe('GitHub: token rejected +1');
  });

  test('a fault outranks a start-up and a slow forge', () => {
    const starting = { cause: 'starting' as const };
    expect(liveStatus(false, [starting, down('github', 'unreachable')])).toBe(
      'GitHub: not reachable',
    );
  });

  test('a forge still starting is not a fault', () => {
    const f = {
      forge: 'github',
      reachable: false,
      starting: true,
      cause: 'starting' as const,
    };
    expect(liveStatus(false, [f])).toBe('Starting up');
  });

  test('a fault outranks a slow forge', () => {
    const slow = { cause: 'slow' as const };
    expect(liveStatus(false, [slow, down('github', 'unreachable')])).toBe(
      'GitHub: not reachable',
    );
  });

  test('Not updating still wins over a fault', () => {
    expect(liveStatus(false, [down('github', 'unauthorized')], true)).toBe(
      'Not updating',
    );
  });

  test('a forge that says nothing about reachable is not a fault', () => {
    const f = { forge: 'github', errorKind: 'unauthorized' };
    expect(liveStatus(false, [f])).toBe('Live');
  });

  test('three forges in trouble read +2', () => {
    expect(
      liveStatus(false, [
        down('github', 'unauthorized'),
        down('forgejo', 'unreachable'),
        down('gitea', 'unreachable'),
      ]),
    ).toBe('GitHub: token rejected +2');
  });

  test('an outage marked as a startup gap reads Starting up', () => {
    const gap = { ...down('github', 'unreachable'), startupGap: true };
    expect(liveStatus(false, [gap])).toBe('Starting up');
  });

  test('a startup gap beside a real fault names the real one', () => {
    const gap = { ...down('forgejo', 'unreachable'), startupGap: true };
    expect(liveStatus(false, [gap, down('github', 'not_found')])).toBe(
      'GitHub: wrong URL',
    );
  });

  describe('a spent budget', () => {
    const spent = (resetsAt: string, remaining = 0) => ({
      forge: 'github',
      reachable: true,
      rateLimits: [{ name: 'rest' as const, limit: 5000, remaining, resetsAt }],
    });
    const later = new Date(NOW + 600_000).toISOString();

    test('names the forge while its reset is ahead', () => {
      expect(liveStatus(false, [spent(later)], false, NOW)).toBe(
        'GitHub: budget spent',
      );
    });

    test('reads Live once the reset has passed', () => {
      expect(liveStatus(false, [spent(ago(60))], false, NOW)).toBe('Live');
    });

    test('reads Live while some budget is left', () => {
      expect(liveStatus(false, [spent(later, 40)], false, NOW)).toBe('Live');
    });

    test('is counted once when the forge is also unreachable', () => {
      const unreachable = { ...spent(later), reachable: false };
      expect(liveStatus(false, [unreachable], false, NOW)).toBe(
        'GitHub: budget spent',
      );
    });

    test('yields to a startup gap on the same forge', () => {
      const gap = { ...spent(later), reachable: false, startupGap: true };
      expect(liveStatus(false, [gap], false, NOW)).toBe('Starting up');
    });

    test('yields to a rejected token on another forge', () => {
      const forges = [spent(later), down('forgejo', 'unauthorized')];
      expect(liveStatus(false, forges, false, NOW)).toBe(
        'Forgejo: token rejected +1',
      );
    });
  });

  test('Paused still wins over a fault', () => {
    expect(liveStatus(true, [down('github', 'unauthorized')])).toBe('Paused');
  });
});

describe('lowBudgetText (#6350)', () => {
  beforeEach(() =>
    registerForgeCapabilities([
      { forge: 'github', capabilities: { label: 'GitHub' } },
    ]),
  );
  afterEach(() => resetForgeCapabilities());
  const later = new Date(NOW + 600_000).toISOString();
  const budget = (remaining: number, resetsAt: string) => [
    {
      forge: 'github',
      rateLimits: [{ name: 'rest' as const, limit: 5000, remaining, resetsAt }],
    },
  ];

  test('names the forge while a budget is low and its reset is ahead', () => {
    expect(lowBudgetText(budget(100, later), NOW)).toBe('GitHub: budget low');
  });

  test('is gone once the reset has passed', () => {
    expect(lowBudgetText(budget(100, ago(60)), NOW)).toBeNull();
  });

  test('is silent while the budget is healthy', () => {
    expect(lowBudgetText(budget(4000, later), NOW)).toBeNull();
  });

  test('is silent for a spent budget, which the status names', () => {
    expect(lowBudgetText(budget(0, later), NOW)).toBeNull();
  });
});
