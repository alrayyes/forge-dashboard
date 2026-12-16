import { describe, expect, test } from 'bun:test';
import type { PullRequestItem, QueuedActionItem } from '#lib/data/wire.js';
import {
  type BoardFooterCellsPage,
  createBoardFooterCells,
} from './board-footer-cells.js';

const item = { repo: 'o/r', number: 1 } as PullRequestItem;
const queued = {
  id: 'q1',
  action: 'update_branch',
} as unknown as QueuedActionItem;
const node = (name: string) => ({ name }) as unknown as HTMLElement;
const nameOf = (e: HTMLElement | null) =>
  (e as unknown as { name: string })?.name;

function page(over: Partial<BoardFooterCellsPage> = {}): BoardFooterCellsPage {
  return {
    merge: () => null,
    updateBranch: () => node('update'),
    dependabotRebase: () => node('dbot-rebase'),
    hasAction: () => false,
    dependabotRecreate: () => node('dbot-recreate'),
    renovateRebase: () => node('reno-rebase'),
    cancelRenovateRebase: () => node('reno-cancel'),
    rerun: () => node('rerun'),
    queueCell: () => null,
    liveQueued: () => null,
    cancelQueued: (_i, _q, text) => node(text),
    verbs: { update_branch: 'update', bot_rebase: 'rebase' },
    hideCells: () => [],
    ...over,
  };
}

describe('board dialog footer cells', () => {
  test('named cells keep the footer order and null what is not offered', () => {
    const { named } = createBoardFooterCells(page());
    expect(named(item).map(([name, cell]) => [name, !!cell])).toEqual([
      ['merge', false],
      ['update_branch', true],
      ['dependabot_rebase', true],
      ['dependabot_recreate', false],
      ['rerun_checks', true],
    ]);
  });

  test('merge and recreate show when offered', () => {
    const { named } = createBoardFooterCells(
      page({
        merge: () => node('merge'),
        hasAction: (_i, a) => a === 'dependabot_recreate',
      }),
    );
    const cells = Object.fromEntries(named(item));
    expect(nameOf(cells.merge)).toBe('merge');
    expect(nameOf(cells.dependabot_recreate)).toBe('dbot-recreate');
  });

  test('extras: queue cell, cancel of a queued action, then hide cells', () => {
    const { extras } = createBoardFooterCells(
      page({
        queueCell: () => node('queue'),
        liveQueued: () => queued,
        hasAction: (_i, a) => a === 'cancel_auto_merge',
        hideCells: () => [node('hide')],
      }),
    );
    expect(extras(item).map(nameOf)).toEqual(['queue', 'Cancel queued update']);
  });

  test('extras skip the queued cancel without a Cancel auto-merge action', () => {
    const { extras } = createBoardFooterCells(
      page({ liveQueued: () => queued }),
    );
    expect(extras(item)).toEqual([]);
  });

  test('the menu holds the rebase, then the hide cells, in two groups', () => {
    const { menu } = createBoardFooterCells(
      page({ hideCells: () => [node('hide'), node('hide7')] }),
    );
    expect(menu(item).map((group) => group.map(nameOf))).toEqual([
      ['reno-rebase', 'reno-cancel'],
      ['hide', 'hide7'],
    ]);
  });

  test('a pending rebase shows its cancel in the menu, not the request', () => {
    const { menu } = createBoardFooterCells(
      page({ renovateRebase: () => null }),
    );
    expect(menu(item).map((group) => group.map(nameOf))[0]).toEqual([
      'reno-cancel',
    ]);
  });

  test('the menu leaves out an empty group', () => {
    const { menu } = createBoardFooterCells(
      page({ renovateRebase: () => null, cancelRenovateRebase: () => null }),
    );
    expect(menu(item)).toEqual([]);
  });
});
