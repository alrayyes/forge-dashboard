/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { createAroundDraw } from './around-draw';

// Around one draw of the pull request list: the unlock watch starts before it,
// and the chips are fitted before anything reads the new rows' places
// (#4971). Moved out of Dashboard.svelte's startDashboard (#6994).

function setup() {
  const calls: string[] = [];
  const container = {} as HTMLElement;
  const around = createAroundDraw({
    unlock: {
      before: (c) => {
        expect(c).toBe(container);
        calls.push('before');
        return 'watch';
      },
      after: (c, w) => {
        expect(c).toBe(container);
        calls.push(`after:${w}`);
      },
      drawn: (c) => {
        expect(c).toBe(container);
        calls.push('drawn');
      },
    },
    fitChips: (c) => {
      expect(c).toBe(container);
      calls.push('fit');
    },
    renderEarlierData: () => calls.push('earlier'),
  });
  return { around, calls, container };
}

test('the issue list is drawn with nothing around it', () => {
  const { around, calls, container } = setup();
  around(false, container)();
  expect(calls).toEqual([]);
});

test('the pull request list is watched from before the draw', () => {
  const { around, calls, container } = setup();
  around(true, container);
  expect(calls).toEqual(['before']);
});

test('once drawn, chips fit before the unlock watch and the banner read the rows', () => {
  const { around, calls, container } = setup();
  const settle = around(true, container);
  settle();
  expect(calls).toEqual(['before', 'fit', 'after:watch', 'drawn', 'earlier']);
});
