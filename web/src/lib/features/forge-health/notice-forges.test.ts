/// <reference types="bun" />
import { afterEach, expect, test } from 'bun:test';
import {
  registerForgeCapabilities,
  resetForgeCapabilities,
} from '../../data/forges';
import { noticeForges } from './notice-forges';

// What the earlier-data notice is told about each forge it names.

afterEach(resetForgeCapabilities);

test('names each forge by its label, in the order asked', () => {
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
    { forge: 'forgejo', capabilities: { label: 'Forgejo' } },
  ]);

  expect(noticeForges(['github', 'forgejo'], []).map((f) => f.label)).toEqual([
    'GitHub',
    'Forgejo',
  ]);
});

// The oldest rows on screen are the ones to be careful with.
test('dates a forge by the oldest of its own hosts', () => {
  const [forge] = noticeForges(
    ['forgejo'],
    [
      { forge: 'forgejo', staleSince: '2026-01-01T09:00:00Z' },
      { forge: 'forgejo' },
      { forge: 'forgejo', staleSince: '2026-01-01T07:00:00Z' },
      { forge: 'github', staleSince: '2026-01-01T01:00:00Z' },
    ],
  );

  expect(forge.staleSince).toBe('2026-01-01T07:00:00Z');
});

test('leaves a forge with no dated rows undated', () => {
  const [forge] = noticeForges(['github'], [{ forge: 'github' }]);

  expect(forge.staleSince).toBeUndefined();
});

// A restart carries each saved forge as starting, and the notice words that
// as the dashboard starting, not as the forge failing.
test('marks a forge starting when every one of its hosts is', () => {
  const [a, b, c] = noticeForges(
    ['github', 'forgejo', 'gitea'],
    [
      { forge: 'github', cause: 'starting' },
      { forge: 'forgejo', cause: 'starting' },
      { forge: 'forgejo', cause: 'slow' },
      { forge: 'gitea', starting: true },
    ],
  );

  expect(a.starting).toBe(true);
  expect(b.starting).toBeFalsy();
  expect(c.starting).toBe(true);
});

test('a refresh counts as refused only with budgets reported, on any host', () => {
  const refused = {
    forge: 'github',
    reachable: false,
    errorKind: 'rate_limited',
  };
  const budgets = [
    {
      name: 'rest',
      limit: 5000,
      remaining: 0,
      resetsAt: '2026-10-22T12:00:00Z',
    },
  ];
  const down = { ...refused, errorKind: 'unreachable' };

  expect(noticeForges(['github'], [refused])[0].refused).toBeUndefined();
  expect(
    noticeForges(['github'], [down, { ...refused, rateLimits: budgets }])[0]
      .refused,
  ).toBe(true);
});

test('marks a forge being read again when every one of its hosts is', () => {
  const again = { starting: true, startingReason: 'reconnect' };
  const [a, b] = noticeForges(
    ['github', 'forgejo'],
    [
      { forge: 'github', ...again },
      { forge: 'forgejo', ...again },
      { forge: 'forgejo', starting: true, startingReason: 'server_start' },
    ],
  );

  expect(a.reconnecting).toBe(true);
  expect(b.reconnecting).toBeFalsy();
});
