/// <reference types="bun" />
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { hideActionCellsIn, hideButtons } from './footer';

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

describe('hideActionCellsIn', () => {
  test('draws the Hide buttons of a row on a forge that answers', () => {
    const cells = hideActionCellsIn(
      () => false,
      () => {},
    );
    expect(cells({ kind: 'regular' }).map((b) => b.textContent)).toEqual([
      'Hide this pull request',
      'Hide for 7 days',
    ]);
  });

  test('draws nothing on a read-only row, whatever its kind', () => {
    const cells = hideActionCellsIn(
      () => true,
      () => {},
    );
    expect(cells({ kind: 'regular' })).toEqual([]);
  });

  test('asks the read-only check about the row at hand', () => {
    const asked: unknown[] = [];
    const row = { kind: 'dependency' };
    hideActionCellsIn(
      (item) => {
        asked.push(item);
        return false;
      },
      () => {},
    )(row);
    expect(asked).toEqual([row]);
  });
});
