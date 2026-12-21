/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { outsideContributor, waitingDays } from './outside-contributor.js';

describe('outsideContributor', () => {
  test('someone else is an outside contributor', () => {
    expect(outsideContributor({ authorIsMe: false })).toBe(
      'Outside contributor',
    );
  });

  test('a first contribution says so, where the forge does', () => {
    expect(
      outsideContributor({ authorIsMe: false, firstContribution: true }),
    ).toBe('First-time contributor');
  });

  test('my own item is not marked', () => {
    expect(
      outsideContributor({ authorIsMe: true, firstContribution: true }),
    ).toBeNull();
  });

  test("a bot's item is not marked", () => {
    expect(
      outsideContributor({ authorIsMe: false, authorIsBot: true }),
    ).toBeNull();
  });

  test('nothing is marked when the server cannot say who I am', () => {
    expect(outsideContributor({ firstContribution: true })).toBeNull();
  });
});

describe('waitingDays', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const hoursAgo = (h: number) => new Date(now - h * 3600_000).toISOString();
  const theirs = { authorIsMe: false, commentCount: 0 };

  test('an item nobody answered waits from when it was opened', () => {
    expect(waitingDays({ ...theirs, createdAt: hoursAgo(72) }, now)).toBe(3);
  });

  test('it waits from the newest comment when that is not mine', () => {
    expect(
      waitingDays(
        {
          ...theirs,
          commentCount: 2,
          createdAt: hoursAgo(500),
          lastCommentAt: hoursAgo(50),
          lastCommentIsMe: false,
        },
        now,
      ),
    ).toBe(2);
  });

  test('an item I answered last waits for nothing', () => {
    expect(
      waitingDays(
        {
          ...theirs,
          commentCount: 1,
          createdAt: hoursAgo(500),
          lastCommentAt: hoursAgo(50),
          lastCommentIsMe: true,
        },
        now,
      ),
    ).toBeNull();
  });

  test('a day or less is no wait', () => {
    expect(waitingDays({ ...theirs, createdAt: hoursAgo(24) }, now)).toBeNull();
  });

  test('one more hour is a day', () => {
    expect(waitingDays({ ...theirs, createdAt: hoursAgo(25) }, now)).toBe(1);
  });

  test('my own item and a bot item wait for nothing', () => {
    expect(
      waitingDays(
        { ...theirs, authorIsMe: true, createdAt: hoursAgo(99) },
        now,
      ),
    ).toBeNull();
    expect(
      waitingDays(
        { ...theirs, authorIsBot: true, createdAt: hoursAgo(99) },
        now,
      ),
    ).toBeNull();
  });

  test('a forge that does not say how many comments says no wait', () => {
    expect(
      waitingDays({ authorIsMe: false, createdAt: hoursAgo(99) }, now),
    ).toBeNull();
  });
});
