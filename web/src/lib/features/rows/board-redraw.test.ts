/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { createBoardRedraw } from './board-redraw.js';

function setup(reconciles: boolean[]) {
  const calls: string[] = [];
  const queue = [...reconciles];
  const redraw = createBoardRedraw({
    reconcile: () => {
      calls.push('reconcile');
      return queue.shift() ?? false;
    },
    render: () => calls.push('render'),
    dialog: {
      redraw: () => calls.push('dialog.redraw'),
      refresh: () => calls.push('dialog.refresh'),
    },
    keepFocusAcross: (draw) => {
      calls.push('focus');
      draw();
    },
  });
  return { calls, redraw };
}

describe('createBoardRedraw', () => {
  test('a held snapshot that lands draws the board and nothing else', () => {
    const { calls, redraw } = setup([true]);
    redraw.render();
    expect(calls).toEqual(['reconcile']);
  });

  test('with nothing waiting it draws, then settles once more', () => {
    const { calls, redraw } = setup([false, false]);
    redraw.render();
    expect(calls).toEqual(['reconcile', 'render', 'reconcile']);
  });

  test('an accepted change redraws the dialog, the board under focus, then the dialog', () => {
    const { calls, redraw } = setup([false, false]);
    redraw.accepted();
    expect(calls).toEqual([
      'dialog.redraw',
      'focus',
      'reconcile',
      'render',
      'reconcile',
      'dialog.refresh',
    ]);
  });
});
