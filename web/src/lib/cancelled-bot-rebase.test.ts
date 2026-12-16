/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  type CancelEntry,
  settleCancelled,
  settleCancelledIn,
} from './cancelled-bot-rebase';

describe('settleCancelled', () => {
  test('keeps a cancel the forge took while the snapshot still lists it', () => {
    const states: Record<string, CancelEntry> = { a: { phase: 'cancelled' } };

    settleCancelled(states, (key) => key === 'a');

    expect(states.a).toEqual({ phase: 'cancelled' });
  });

  test('forgets it once a snapshot no longer lists the cancel', () => {
    const states: Record<string, CancelEntry> = { a: { phase: 'cancelled' } };

    settleCancelled(states, () => false);

    expect(states.a).toBeUndefined();
  });

  test('leaves a cancel that is still posting or locked alone', () => {
    const states: Record<string, CancelEntry> = {
      a: { phase: 'requesting' },
      b: { phase: 'locked' },
    };

    settleCancelled(states, () => false);

    expect(Object.keys(states)).toEqual(['a', 'b']);
  });
});

describe('settleCancelledIn', () => {
  const keyOf = (p: { id: string }) => p.id;

  test('keeps the cancel of a pull request that still lists it', () => {
    const states: Record<string, CancelEntry> = {
      a: { phase: 'cancelled' },
      b: { phase: 'cancelled' },
    };

    settleCancelledIn(
      states,
      [{ id: 'a' }, { id: 'b' }],
      (p) => p.id === 'a',
      keyOf,
    );

    expect(Object.keys(states)).toEqual(['a']);
  });

  test('does not look at the pull requests when nothing is cancelled', () => {
    const states: Record<string, CancelEntry> = { a: { phase: 'requesting' } };
    let looked = false;

    settleCancelledIn(
      states,
      [{ id: 'a' }],
      () => {
        looked = true;
        return false;
      },
      keyOf,
    );

    expect(looked).toBe(false);
    expect(states.a).toEqual({ phase: 'requesting' });
  });
});
