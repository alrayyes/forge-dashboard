import { describe, expect, test } from 'bun:test';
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
