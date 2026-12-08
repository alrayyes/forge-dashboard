/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { liftRateLimitBlocks } from './lifted-blocks';

const NOW = Date.parse('2026-01-01T12:00:00Z');
const budget = (name: 'rest' | 'graphql', resetsAt: string) => ({
  name,
  limit: 5000,
  remaining: 0,
  resetsAt,
});

describe('liftRateLimitBlocks', () => {
  test('drops the block of a budget that has reset, and keeps the others', () => {
    const blocked = (code: string) => ({ code, message: '' });
    const row = {
      forge: 'github',
      allowedActions: [
        { action: 'merge' as const, blocked: blocked('rate_limited') },
        { action: 'auto_merge' as const, blocked: blocked('rate_limited') },
        { action: 'close' as const, blocked: blocked('permission') },
      ],
    };
    const forges = [
      {
        forge: 'github',
        reachable: true,
        rateLimits: [
          budget('rest', '2026-01-01T11:59:00Z'),
          budget('graphql', '2026-01-01T12:30:00Z'),
        ],
      },
    ];

    liftRateLimitBlocks([row], forges, NOW);

    const codes = row.allowedActions.map((a) => a.blocked?.code ?? 'none');
    expect(codes).toEqual(['none', 'rate_limited', 'permission']);
  });
});
