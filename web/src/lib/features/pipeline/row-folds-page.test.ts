/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { rowFoldsPage } from './row-folds-page';

// What the page tells the row folds: when a draw must wait and which list to
// redraw. Moved out of Dashboard.svelte's startDashboard (#6994).

type View = 'pulls' | 'issues' | 'other';

function setup(
  over: Partial<{
    view: View;
    destroyed: boolean;
    paused: boolean;
    frozen: boolean;
    resting: boolean;
  }> = {},
) {
  const s = {
    view: 'pulls' as View,
    destroyed: false,
    paused: false,
    frozen: false,
    resting: false,
    ...over,
  };
  const calls: string[] = [];
  const page = rowFoldsPage({
    find: (key) => ({ key }) as never,
    destroyed: () => s.destroyed,
    view: () => s.view,
    paused: () => s.paused,
    frozen: () => s.frozen,
    pointerRests: () => s.resting,
    keepPlace: (draw) => {
      calls.push('place');
      draw();
    },
    keepFocusAcross: (draw) => {
      calls.push('focus');
      draw();
    },
    drawIssues: () => calls.push('issues'),
    drawPulls: () => calls.push('pulls'),
  });
  return { s, page, calls };
}

test('nothing holds the board on the pull request list', () => {
  expect(setup().page.held()).toBe(false);
});

test('each reason holds the board', () => {
  for (const over of [
    { destroyed: true },
    { view: 'other' as View },
    { paused: true },
    { frozen: true },
    { resting: true },
  ]) {
    expect(setup(over).page.held()).toBe(true);
  }
});

test('the issue list is held by the same reasons', () => {
  expect(setup({ view: 'issues' }).page.held()).toBe(false);
  expect(setup({ view: 'issues', paused: true }).page.held()).toBe(true);
});

test('draw keeps the place on the issue list', () => {
  const { page, calls } = setup({ view: 'issues' });
  page.draw();
  expect(calls).toEqual(['place', 'issues']);
});

test('draw keeps focus across the pull request list', () => {
  const { page, calls } = setup();
  page.draw();
  expect(calls).toEqual(['focus', 'pulls']);
});

test('find passes through', () => {
  expect(setup().page.find('k')).toEqual({ key: 'k' } as never);
});
