/// <reference types="bun" />

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { markFreshRead } from '../../data/forge-starting';

const { healthAnnouncement } = await import('./health-announcement');
const { registerForgeCapabilities, resetForgeCapabilities } = await import(
  '../../data/forges'
);

const inAnHour = new Date(Date.now() + 3_600_000).toISOString();
const anHourAgo = new Date(Date.now() - 3_600_000).toISOString();
const budget = (remaining: number, resetsAt = inAnHour) => ({
  limit: 5000,
  remaining,
  resetsAt,
});
const github = { forge: 'github', reachable: true };

beforeEach(() => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
    { forge: 'forgejo', capabilities: { label: 'Forgejo' } },
  ]);
});

afterEach(resetForgeCapabilities);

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

// The banner says the full refresh failed; so does the spoken line (#6823).
test('a forge read just before its snapshot says the full refresh failed', () => {
  const read = '2026-12-10T22:15:20Z';
  const f = markFreshRead(
    {
      forge: 'github',
      reachable: false,
      errorKind: 'unreachable',
      staleSince: read,
      freshestReadAt: read,
    },
    '2026-12-10T22:15:30Z',
  );
  expect(healthAnnouncement([f])).toBe('GitHub full refresh failed');
  expect(healthAnnouncement([{ ...f, freshRead: undefined }])).toBe(
    'GitHub unreachable',
  );
});
