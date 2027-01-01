import { expect, test } from 'vitest';
import { createPageTeardown } from './page-teardown';
import { stopPageInOrder, type TeardownParts } from './wire-teardown-steps';

// The order the page stops things in: what must hear of the page ending before
// its window listeners are aborted comes first, and the rest follows in the
// order Dashboard.svelte always had. Moved out of startDashboard (#6994).

function setup() {
  const calls: string[] = [];
  const page = createPageTeardown();
  const note = (name: string) => () => {
    calls.push(name);
  };
  const destroyable = (name: string) => ({ destroy: note(name) });
  const parts: TeardownParts = {
    following: destroyable('following'),
    clock: {
      stopServiceStatus: note('serviceStatus'),
      stopTimezone: note('timezone'),
      stopTick: note('tick'),
    },
    leavePage: note('leavePage'),
    titleHover: destroyable('titleHover'),
    rowCells: destroyable('rowCells'),
    footerButtons: destroyable('footerButtons'),
    headerParts: destroyable('headerParts'),
    picks: destroyable('picks'),
    stopSlashShortcut: note('slash'),
    holdsPointer: { stop: note('holds') },
    reads: { stop: note('reads') },
    waits: destroyable('waits'),
    stopBanners: note('banners'),
    rowFolds: destroyable('rowFolds'),
    hiddenPulls: destroyable('hiddenPulls'),
  };
  page.leaving.signal.addEventListener('abort', () => calls.push('ABORT'));
  return { calls, end: stopPageInOrder(page.teardown, parts) };
}

test('the page stops following and the status resource, then aborts, then the rest', () => {
  const { calls, end } = setup();
  end();
  expect(calls).toEqual([
    'following',
    'serviceStatus',
    'ABORT',
    'leavePage',
    'titleHover',
    'rowCells',
    'footerButtons',
    'headerParts',
    'picks',
    'timezone',
    'slash',
    'holds',
    'reads',
    'waits',
    'tick',
    'banners',
    'rowFolds',
    'hiddenPulls',
  ]);
});

test('nothing is stopped before the page ends', () => {
  const { calls } = setup();
  expect(calls).toEqual([]);
});
