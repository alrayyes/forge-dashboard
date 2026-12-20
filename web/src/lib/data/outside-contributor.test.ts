/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { outsideContributor } from './outside-contributor.js';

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
