/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { queueableAction } from './queueable';

const row = (code?: string, behind = true) => ({
  behind,
  allowedActions: [
    {
      action: 'update_branch' as const,
      ...(code ? { blocked: { code, message: '' } } : {}),
    },
  ],
});

describe('queueableAction', () => {
  test('an open action, or one blocked only by the rate limit', () => {
    expect(queueableAction(row() as never)).toBe('update_branch');
    expect(queueableAction(row('rate_limited') as never)).toBe('update_branch');
  });

  test('not one blocked for another reason, nor on a row not behind', () => {
    expect(queueableAction(row('conflict') as never)).toBeNull();
    expect(queueableAction(row(undefined, false) as never)).toBeNull();
  });
});
