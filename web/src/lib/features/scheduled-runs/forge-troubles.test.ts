import { beforeEach, describe, expect, test } from 'bun:test';
import { registerForgeCapabilities } from '#lib/data/forges.js';
import { forgeTroubles, unreadSentences } from './forge-troubles.js';
import type { ScheduledRow } from './scheduled-runs.js';

const NOW = Date.parse('2026-03-10T12:00:00Z');
const MINUTE = 60_000;
const at = (minutes: number) => new Date(NOW + minutes * MINUTE).toISOString();

const rows = [
  { forge: 'github', lastRunReadAt: at(-42) },
  { forge: 'github', lastRunReadAt: at(-50) },
] as ScheduledRow[];

beforeEach(() =>
  registerForgeCapabilities([
    { forge: 'github', capabilities: { label: 'GitHub' } },
  ]),
);

describe('a forge that can’t be read', () => {
  test('says how old its rows are', () => {
    expect(
      forgeTroubles([{ forge: 'github', reachable: false }], rows, NOW),
    ).toEqual([
      {
        forge: 'github',
        sentence:
          'GitHub can’t be read right now, so its rows are the ones last read 42 min ago.',
      },
    ]);
  });

  test('says when a spent limit comes back', () => {
    const [said] = forgeTroubles(
      [
        {
          forge: 'github',
          reachable: true,
          rateLimits: [
            { name: 'rest', limit: 5000, remaining: 0, resetsAt: at(30) },
          ],
        },
      ],
      rows,
      NOW,
    );
    expect(said.sentence).toContain(
      'GitHub’s request limit is used up, so its rows are the ones last read 42 min ago. They update after ',
    );
  });

  test('says nothing for a forge that answers, or one with no rows', () => {
    expect(
      forgeTroubles(
        [
          { forge: 'github', reachable: true },
          { forge: 'forgejo', reachable: false },
        ],
        rows,
        NOW,
      ),
    ).toEqual([]);
  });
});

describe('repositories that were never read', () => {
  const unread = (fullName: string, reason: 'failed' | 'notReadYet') => ({
    forge: 'github' as const,
    fullName,
    reason,
    readAt: null,
  });

  test('names one', () => {
    expect(unreadSentences([unread('acme/a', 'failed')], new Set())).toEqual([
      'acme/a couldn’t be read, so its workflows may be missing.',
    ]);
  });

  test('counts several, apart by why', () => {
    expect(
      unreadSentences(
        [
          unread('acme/a', 'notReadYet'),
          unread('acme/b', 'notReadYet'),
          unread('acme/c', 'failed'),
        ],
        new Set(),
      ),
    ).toEqual([
      '2 repositories haven’t been read yet, so their workflows may be missing.',
      'acme/c couldn’t be read, so its workflows may be missing.',
    ]);
  });

  test('leaves out a forge already spoken for, and rows kept from before', () => {
    expect(
      unreadSentences([unread('acme/a', 'failed')], new Set(['github'])),
    ).toEqual([]);
    expect(
      unreadSentences(
        [{ ...unread('acme/a', 'failed'), readAt: at(-5) }],
        new Set(),
      ),
    ).toEqual([]);
  });
});
