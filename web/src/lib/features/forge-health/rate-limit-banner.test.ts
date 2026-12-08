/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { teachShippedForges } from '../../forges-fixture';

beforeEach(teachShippedForges);

const { computeRateLimitAlerts, rateLimitNews, rateLimitRows } = await import(
  './rate-limit-banner'
);
const { registerForgeCapabilities, resetForgeCapabilities } = await import(
  '../../forges'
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
const fmt = { time: (iso: string) => `T(${iso})`, now };

const rows = (...forges: Parameters<typeof computeRateLimitAlerts>[0]) =>
  rateLimitRows(computeRateLimitAlerts(forges, now), fmt);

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

describe('rateLimitRows', () => {
  test('both budgets spent', () => {
    const [row] = rows({
      forge: 'github',
      rateLimits: [
        { name: 'rest', ...budget(0) },
        { name: 'graphql', ...budget(0) },
      ],
    });
    expect(row.low).toBe(false);
    expect(row.label).toBe(
      `GitHub is rate limited. Read-only until T(${soon}).`,
    );
    expect(row.timer).toBe('resets in 10m 0s');
    expect(row.why?.summaryLabel).toBe("Why? About GitHub's rate limit");
    expect(row.why?.text).toStartWith('GitHub gives each token');
    expect(row.why?.docs?.url).toBe(helpUrl);
    expect(row.why?.docs?.text).toBe(
      "GitHub's rate limit rules (opens in a new tab)",
    );
  });

  test('only REST spent', () => {
    const [row] = rows({
      forge: 'github',
      rateLimits: [
        { name: 'rest', ...budget(0) },
        { name: 'graphql', ...budget(4000) },
      ],
    });
    expect(row.label).toBe(
      `GitHub's REST budget is spent. Merge, Update branch, rebase and Close are unavailable until T(${soon}). Enable auto-merge still works.`,
    );
  });

  test('only GraphQL spent', () => {
    const [row] = rows({
      forge: 'github',
      rateLimits: [
        { name: 'rest', ...budget(4000) },
        { name: 'graphql', ...budget(0) },
      ],
    });
    expect(row.label).toBe(
      `GitHub's GraphQL budget is spent. Enable auto-merge is unavailable until T(${soon}); everything else works.`,
    );
  });

  test('running low says the band, counts what is left and offers no Why?', () => {
    const [row] = rows({
      forge: 'github',
      rateLimits: [{ name: 'rest', ...budget(200) }],
    });
    expect(row.low).toBe(true);
    expect(row.label).toBe(
      `Rate limit running low — GitHub REST, under 5% left, resets at T(${soon})`,
    );
    expect(row.timer).toBe(
      `${(200).toLocaleString()} of ${(5000).toLocaleString()} requests left — resets in 10m 0s`,
    );
    expect(row.why).toBeNull();
  });

  test('the countdown drops the minutes, and then gives up counting', () => {
    const alerts = computeRateLimitAlerts(
      [{ forge: 'github', rateLimits: [{ name: 'rest', ...budget(0) }] }],
      now,
    );
    const at = (when: number) =>
      rateLimitRows(alerts, { ...fmt, now: when })[0].timer;
    expect(at(Date.parse(soon) - 59_500)).toBe('resets in 59s');
    expect(at(Date.parse(soon))).toBe('resets any moment');
  });

  test('a budget with no help link links no rules', () => {
    registerForgeCapabilities([{ forge: 'gitea' }]);
    const [row] = rows({
      forge: 'gitea',
      rateLimits: [{ name: 'rest', ...budget(0), helpUrl: undefined }],
    });
    expect(row.why?.text).toContain('a proxy in front of it does');
    expect(row.why?.docs).toBeNull();
  });
});

describe('rateLimitNews', () => {
  const news = (remaining: number) =>
    rateLimitNews(
      computeRateLimitAlerts(
        [
          {
            forge: 'github',
            rateLimits: [{ name: 'rest', ...budget(remaining) }],
          },
        ],
        now,
      ),
    );

  test('a count that moves inside its band is not news', () => {
    expect(news(200)).toBe(news(150));
  });

  test('a new band, and a spent budget, are', () => {
    expect(news(60)).not.toBe(news(200));
    expect(news(0)).not.toBe(news(60));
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
