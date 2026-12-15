import { afterEach, describe, expect, test } from 'bun:test';
import { registerForgeCapabilities, resetForgeCapabilities } from './forges.js';
import { detailsOf, hasDetails } from './live-details.js';

const NOW = Date.parse('2026-12-15T12:00:00Z');
const ahead = new Date(NOW + 3_600_000).toISOString();
const budget = (remaining: number) => ({
  name: 'rest' as const,
  limit: 5000,
  remaining,
  resetsAt: ahead,
});

describe('detailsOf (#6350)', () => {
  test('a spent budget offers no retry', () => {
    const d = detailsOf({ forge: 'github', rateLimits: [budget(0)] }, NOW);
    expect(d.retry).toBe(false);
  });

  test('an unreachable forge offers a retry', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unreachable' },
      NOW,
    );
    expect(d.retry).toBe(true);
  });

  test('a rejected token offers no retry, since only a new token helps', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unauthorized' },
      NOW,
    );
    expect(d.retry).toBe(false);
  });

  test('an expired sign-in offers no retry, since only signing in helps', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'signin_expired' },
      NOW,
    );
    expect(d.words).toBe('sign-in expired');
    expect(d.retry).toBe(false);
  });

  test('a failing upstream offers a retry', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'upstream_error' },
      NOW,
    );
    expect(d.retry).toBe(true);
  });

  test('names the fault in the status words', () => {
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unauthorized' },
      NOW,
    );
    expect(d.words).toBe('token rejected');
  });

  test('lists each budget with what is left', () => {
    const d = detailsOf({ forge: 'github', rateLimits: [budget(100)] }, NOW);
    expect(d.budgets[0]).toContain('REST: 100 of 5,000 left');
  });
});

describe('detailsOf links and age (#6350)', () => {
  afterEach(resetForgeCapabilities);
  const withStatusPage = () =>
    registerForgeCapabilities([
      {
        forge: 'github',
        capabilities: { statusPageUrl: 'https://www.githubstatus.com' },
      },
    ]);

  test('links the forge status page for an unreachable forge', () => {
    withStatusPage();
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unreachable' },
      NOW,
    );
    expect(d.statusUrl).toBe('https://www.githubstatus.com');
  });

  test('links no status page for a healthy forge', () => {
    withStatusPage();
    expect(
      detailsOf({ forge: 'github', rateLimits: [budget(9)] }, NOW).statusUrl,
    ).toBe('');
  });

  test('links the rate limit docs for a spent budget that carries them', () => {
    const spent = { ...budget(0), helpUrl: 'https://docs.example/limits' };
    const d = detailsOf({ forge: 'github', rateLimits: [spent] }, NOW);
    expect(d.docsUrl).toBe('https://docs.example/limits');
  });

  test('says when the last complete read was', () => {
    const f = {
      forge: 'github',
      reachable: false,
      errorKind: 'unreachable',
      staleSince: new Date(NOW - 5 * 60_000).toISOString(),
    };
    expect(detailsOf(f, NOW).age).toBe('Showing data from 5m ago');
  });

  test('has no age for an unusable stale time', () => {
    const f = {
      forge: 'github',
      reachable: false,
      errorKind: 'unreachable',
      staleSince: '0001-01-01T00:00:00Z',
    };
    expect(detailsOf(f, NOW).age).toBeNull();
  });

  test('has no age for a forge that is not at fault', () => {
    const f = {
      forge: 'github',
      staleSince: new Date(NOW - 300_000).toISOString(),
    };
    expect(detailsOf(f, NOW).age).toBeNull();
  });

  test('links no status page for a spent budget', () => {
    withStatusPage();
    expect(
      detailsOf({ forge: 'github', rateLimits: [budget(0)] }, NOW).statusUrl,
    ).toBe('');
  });

  test('links no status page for a rejected token', () => {
    withStatusPage();
    const d = detailsOf(
      { forge: 'github', reachable: false, errorKind: 'unauthorized' },
      NOW,
    );
    expect(d.statusUrl).toBe('');
  });

  test('has no age when the server gives no stale time', () => {
    const f = { forge: 'github', reachable: false, errorKind: 'unreachable' };
    expect(detailsOf(f, NOW).age).toBeNull();
  });
});

describe('detailsOf, a spent budget (#6350)', () => {
  const spentForge = (helpUrl?: string) => ({
    forge: 'github',
    rateLimits: [{ ...budget(0), ...(helpUrl ? { helpUrl } : {}) }],
  });

  test("says why the limit is the forge's", () => {
    const d = detailsOf(spentForge('https://docs.example/limits'), NOW);
    expect(d.why?.text).toContain('not a fault in the dashboard');
  });

  test('lists what still works', () => {
    expect(detailsOf(spentForge(), NOW).stillWorks.length).toBeGreaterThan(0);
  });

  test('says no why for a forge that is not spent', () => {
    const d = detailsOf({ forge: 'github', rateLimits: [budget(100)] }, NOW);
    expect(d.why).toBeNull();
  });

  test('lists nothing that still works for a forge that is not spent', () => {
    const d = detailsOf({ forge: 'github', rateLimits: [budget(100)] }, NOW);
    expect(d.stillWorks).toEqual([]);
  });

  test('says why for a spent budget beside a rejected token', () => {
    const f = {
      ...spentForge(),
      reachable: false,
      errorKind: 'unauthorized',
    };
    expect(detailsOf(f, NOW).why).not.toBeNull();
  });

  test('says which actions a spent REST budget turns off', () => {
    const f = {
      forge: 'github',
      rateLimits: [budget(0), { ...budget(100), name: 'graphql' as const }],
    };
    expect(detailsOf(f, NOW).off).toContain('Merge, Update branch');
  });

  test('says which action a spent GraphQL budget turns off', () => {
    const f = {
      forge: 'github',
      rateLimits: [{ ...budget(0), name: 'graphql' as const }],
    };
    expect(detailsOf(f, NOW).off).toContain('Enable auto-merge is unavailable');
  });

  test('says read-only when both budgets are spent', () => {
    const f = {
      forge: 'github',
      rateLimits: [budget(0), { ...budget(0), name: 'graphql' as const }],
    };
    expect(detailsOf(f, NOW).off).toContain('Read-only');
  });

  test('says read-only for a forge with no GraphQL budget and a spent REST one', () => {
    expect(detailsOf(spentForge(), NOW).off).toContain('Read-only');
  });

  test('says nothing is off when no budget is spent', () => {
    const d = detailsOf({ forge: 'github', rateLimits: [budget(100)] }, NOW);
    expect(d.off).toBeNull();
  });
});

describe('hasDetails (#6350)', () => {
  test('is false when every forge is healthy', () => {
    expect(hasDetails([{ forge: 'github' }], NOW)).toBe(false);
  });

  test('is true when a forge has a fault', () => {
    expect(
      hasDetails(
        [{ forge: 'github', reachable: false, errorKind: 'unreachable' }],
        NOW,
      ),
    ).toBe(true);
  });

  test('is true when a forge reports a budget', () => {
    expect(
      hasDetails([{ forge: 'github', rateLimits: [budget(4000)] }], NOW),
    ).toBe(true);
  });
});
