import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  isBuilt,
  isDependabot,
  isRenovate,
  lockedRenovate,
  rowKeyOf,
  unlessRetrySaid,
} from './row-dom.js';

// No DOM in a unit test: an element is whatever HTMLElement says it is.
class Element {}
const real = globalThis.HTMLElement;
beforeAll(() => {
  globalThis.HTMLElement = Element as never;
});
afterAll(() => {
  globalThis.HTMLElement = real;
});

describe('row controls', () => {
  test('a built control, a Dependabot offer and a Renovate offer', () => {
    const controls = [new Element(), { kind: 'locked' }, { label: 'x' }, null];
    expect(controls.map(isBuilt)).toEqual([true, false, false, false]);
    expect(controls.map(isDependabot)).toEqual([false, true, false, false]);
    expect(controls.map(isRenovate)).toEqual([false, false, true, false]);
  });

  test('a second Retry for the same reason is left out', () => {
    const offer = { kind: 'locked', reason: 'down', retry: () => {} } as never;
    expect(unlessRetrySaid(offer, [])).toBe(offer);
    expect(unlessRetrySaid(offer, [], [offer])).toBeNull();
  });

  test('a locked Renovate offer carries the reason', () => {
    expect(lockedRenovate('Rebase', { reason: 'down' })).toEqual({
      label: 'Rebase',
      lock: 'down',
    });
  });

  test('a row is keyed by its pull request or its issue', () => {
    const row = (dataset: object) => ({ dataset }) as unknown as HTMLElement;
    expect(rowKeyOf(row({ prKey: 'p' }))).toBe('p');
    expect(rowKeyOf(row({ issueKey: 'i' }))).toBe('i');
    expect(rowKeyOf(row({}))).toBeUndefined();
  });
});
