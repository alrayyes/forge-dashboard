import { expect, mock, test } from 'bun:test';
import { createPullRows } from '#lib/data/row-holds.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createAutoMergeChoice } from './auto-merge-choice.js';

const AT = '2026-01-01T10:00:00.000Z';
const LATER = '2026-01-01T10:00:05.000Z';

const armed = () =>
  ({
    forge: 'f',
    repo: 'o/n',
    number: 7,
    autoMergeEnabled: true,
    autoMergeHeldBy: 'forge',
    autoMerge: { state: 'waiting', message: 'waiting' },
    allowedActions: [{ action: 'cancel_auto_merge', primary: true }],
  }) as unknown as PullRequestItem;

const off = {
  autoMergeEnabled: false,
  allowedActions: [{ action: 'auto_merge', primary: true }],
};

function setUp(shown: PullRequestItem[] = []) {
  const page = {
    generatedAt: () => AT,
    lists: () => [shown],
    redraw: mock(() => {}),
  };
  return { page, choice: createAutoMergeChoice(page) };
}

const answer = (date?: string) =>
  new Response(null, { status: 204, headers: date ? { Date: date } : {} });

test('an accepted cancel is drawn on the rows already shown', () => {
  const [item, copy] = [armed(), armed()];
  const { page, choice } = setUp([copy]);
  choice.accept(item, false, answer());
  for (const p of [item, copy]) {
    expect(p).toMatchObject(off);
    expect(p.autoMerge).toBeUndefined();
    expect(p.autoMergeHeldBy).toBeUndefined();
  }
  expect(page.redraw).toHaveBeenCalledTimes(1);
});

test('an accepted enable offers the cancel', () => {
  const { choice } = setUp();
  const item = { ...armed(), ...off } as PullRequestItem;
  choice.accept(item, true, answer());
  expect(item).toMatchObject({
    autoMergeEnabled: true,
    allowedActions: [{ action: 'cancel_auto_merge' }],
  });
});

test('a read no newer than the answer does not put the old state back', () => {
  const { choice } = setUp();
  choice.accept(armed(), false, answer());
  expect(choice.withChoices([armed()], AT)[0]).toMatchObject(off);
  expect(choice.withChoices([armed()], AT)[0]).toMatchObject(off);
});

test("the server's own clock on the answer outranks an older board", () => {
  const { choice } = setUp();
  choice.accept(armed(), false, answer('Thu, 01 Jan 2026 10:00:03 GMT'));
  const between = '2026-01-01T10:00:02.000Z';
  expect(choice.withChoices([armed()], between)[0]).toMatchObject(off);
  expect(choice.withChoices([armed()], LATER)[0]).toMatchObject({
    autoMergeEnabled: true,
  });
});

test('a newer read is believed, and ends the choice', () => {
  const { choice } = setUp();
  choice.accept(armed(), false, answer());
  const on = { autoMergeEnabled: true };
  expect(choice.withChoices([armed()], LATER)[0]).toMatchObject(on);
  expect(choice.withChoices([armed()], AT)[0]).toMatchObject(on);
});

test('a held board shows the accepted change to the dialog that reads it (#6178)', () => {
  const noop = () => {};
  let held = false;
  const rows = createPullRows<PullRequestItem>({
    sort: (items) => items,
    listed: () => true,
    draw: noop,
    adopt: noop,
    announce: noop,
    offer: noop,
    idle: noop,
    paused: () => false,
    listHeld: () => false,
    glide: (_change: unknown, draw: () => void) => draw(),
    frozen: () => held,
    followDialog: () => null,
    dropFailures: noop,
    refreshDialogChrome: noop,
    cue: noop,
    answering: () => true,
  });
  const offIt = () => ({ ...armed(), ...off }) as PullRequestItem;
  rows.ingest([offIt()], true, new Set());
  // A later snapshot lands while the board is held: the screen keeps the
  // older objects the dialog's footer reads.
  held = true;
  rows.ingest([offIt()], false, new Set());
  const choice = createAutoMergeChoice({
    generatedAt: () => AT,
    lists: () => rows.copies(),
    redraw: noop,
  });
  choice.accept(offIt(), true, answer());
  expect(rows.shown.items[0]).toMatchObject({
    autoMergeEnabled: true,
    allowedActions: [{ action: 'cancel_auto_merge' }],
  });
});
