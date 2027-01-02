/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { teachShippedForges } from '../../data/forges-fixture';

beforeEach(teachShippedForges);

const { computeRateLimitAlerts } = await import('./rate-limit-banner');
const { registerForgeCapabilities, resetForgeCapabilities } = await import(
  '../../data/forges'
);

const now = Date.parse('2030-01-01T12:00:00Z');
const soon = '2030-01-01T12:10:00Z';
const later = '2030-01-01T12:30:00Z';
const past = '2030-01-01T11:50:00Z';
const helpUrl = 'https://docs.example/rate-limits';
const budget = (remaining: number, resetsAt = soon) => ({
  limit: 5000,
  remaining,
  resetsAt,
  helpUrl,
});
const rows = (...forges: Parameters<typeof computeRateLimitAlerts>[0]) =>
  computeRateLimitAlerts(forges, now);

afterEach(resetForgeCapabilities);

describe('computeRateLimitAlerts', () => {
  test('a forge with budget to spare has none', () => {
    expect(
      computeRateLimitAlerts(
        [{ forge: 'github', rateLimits: [{ name: 'rest', ...budget(4000) }] }],
        now,
      ),
    ).toEqual([]);
  });

  test('both budgets spent are one read-only alert, until the later reset', () => {
    expect(
      computeRateLimitAlerts(
        [
          {
            forge: 'github',
            rateLimits: [
              { name: 'rest', ...budget(0, later) },
              { name: 'graphql', ...budget(0) },
            ],
          },
        ],
        now,
      ),
    ).toEqual([
      {
        kind: 'readonly',
        forge: 'github',
        label: 'GitHub',
        rest: true,
        graphql: true,
        resetsAt: later,
        helpUrl,
      },
    ]);
  });

  test('a forge with no GraphQL budget has nothing there to keep working', () => {
    expect(
      computeRateLimitAlerts(
        [{ forge: 'forgejo', rateLimits: [{ name: 'rest', ...budget(0) }] }],
        now,
      ),
    ).toMatchObject([{ kind: 'readonly', rest: true, graphql: true }]);
  });

  test('a spent budget past its reset is no alert', () => {
    expect(
      computeRateLimitAlerts(
        [
          {
            forge: 'github',
            rateLimits: [{ name: 'rest', ...budget(0, past) }],
          },
        ],
        now,
      ),
    ).toEqual([]);
  });

  test('one budget spent and the other running low are two alerts', () => {
    expect(
      computeRateLimitAlerts(
        [
          {
            forge: 'github',
            rateLimits: [
              { name: 'rest', ...budget(0) },
              { name: 'graphql', ...budget(200) },
            ],
          },
        ],
        now,
      ),
    ).toMatchObject([
      { kind: 'readonly', rest: true, graphql: false },
      {
        kind: 'low',
        label: 'GitHub GraphQL',
        remaining: 200,
        limit: 5000,
        band: 'under 5%',
      },
    ]);
  });
});

describe('a forge the unreachable banner calls rate limited (#6344)', () => {
  test('has no second row saying its budget runs low', () => {
    const low = [{ name: 'graphql' as const, ...budget(100) }];
    expect(
      rows({
        forge: 'github',
        reachable: false,
        errorKind: 'rate_limited',
        rateLimits: low,
      }),
    ).toEqual([]);
    expect(
      rows({ forge: 'github', reachable: true, rateLimits: low }),
    ).toHaveLength(1);
  });
});
