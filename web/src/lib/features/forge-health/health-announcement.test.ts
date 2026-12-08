/// <reference types="bun" />
import { beforeAll, describe, expect, test } from 'bun:test';

const { healthAnnouncement } = await import('./health-announcement');
const { registerForgeCapabilities } = await import('../../forges');

const inAnHour = new Date(Date.now() + 3_600_000).toISOString();
const anHourAgo = new Date(Date.now() - 3_600_000).toISOString();
const budget = (remaining: number, resetsAt = inAnHour) => ({
  limit: 5000,
  remaining,
  resetsAt,
});
const github = { forge: 'github', reachable: true };

beforeAll(() => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
    { forge: 'forgejo', capabilities: { label: 'Forgejo' } },
  ]);
});

describe('what the forge health live region says', () => {
  test('nothing before a forge has reported', () => {
    expect(healthAnnouncement([])).toBe('');
  });

  test('each forge in turn, with no count or time', () => {
    expect(
      healthAnnouncement([
        { ...github, rateLimits: [{ name: 'rest', ...budget(4800) }] },
        { forge: 'forgejo', reachable: false },
      ]),
    ).toBe('GitHub reachable. Forgejo unreachable');
  });

  test('a spent budget outranks a low one', () => {
    expect(
      healthAnnouncement([
        {
          ...github,
          rateLimits: [
            { name: 'rest', ...budget(0) },
            { name: 'graphql', ...budget(100) },
          ],
        },
      ]),
    ).toBe('GitHub reachable, rate limited');
  });

  test('the tighter of two low budgets gives the band', () => {
    expect(
      healthAnnouncement([
        {
          ...github,
          rateLimits: [
            { name: 'rest', ...budget(200) },
            { name: 'graphql', ...budget(60) },
          ],
        },
      ]),
    ).toBe('GitHub reachable, rate limit low, under 2% left');
  });

  test('a spent budget past its reset is neither', () => {
    expect(
      healthAnnouncement([
        { ...github, rateLimits: [{ name: 'rest', ...budget(0, anHourAgo) }] },
      ]),
    ).toBe('GitHub reachable');
  });
});

test('a forge refused for its limit says rate limited once (#6344)', () => {
  for (const remaining of [0, 100])
    expect(
      healthAnnouncement([
        {
          ...github,
          reachable: false,
          errorKind: 'rate_limited',
          rateLimits: [{ name: 'graphql', ...budget(remaining) }],
        },
      ]),
    ).toBe('GitHub rate limited');
});
