/// <reference types="bun" />
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { hideButtons } from './footer';

// `bun test` has no DOM, so document is a fake that keeps what footer.ts
// writes to a button.
class FakeButton {
  className = '';
  textContent = '';
  type = '';
  addEventListener() {}
}

const real = (globalThis as { document?: unknown }).document;
beforeAll(() => {
  (globalThis as { document?: unknown }).document = {
    createElement: () => new FakeButton(),
  };
});
afterAll(() => {
  (globalThis as { document?: unknown }).document = real;
});

describe('hideButtons', () => {
  test('a regular pull request gets both Hide buttons', () => {
    expect(
      hideButtons({ kind: 'regular' }, () => {}).map((b) => b.textContent),
    ).toEqual(['Hide this pull request', 'Hide for 7 days']);
  });

  test('a dependency pull request gets none', () => {
    expect(hideButtons({ kind: 'dependency' }, () => {})).toEqual([]);
  });
});
