/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { type BulkWiring, wireBulkActions } from './bulk-wiring';

// The wiring with the page stood in for: each lock is read from the map its
// action leaves it in, and nothing is read before a run asks.

type Row = Parameters<ReturnType<typeof wireBulkActions>['setRows']>[0][number];

const row = (number: number): Row =>
  ({
    forge: 'github',
    repo: 'o/r',
    number,
    title: 't',
    updatedAt: '2026-01-01',
    allowedActions: [],
  }) as unknown as Row;

function wire(over: Partial<BulkWiring<Row>> = {}) {
  const locks = {
    update: {} as Record<string, { phase?: string }>,
    rerun: {} as Record<string, { phase?: string }>,
    renovate: {} as Record<string, { phase?: string }>,
    dependabot: {} as Record<string, { phase?: string }>,
  };
  const never = () => {
    throw new Error('read at construction');
  };
  const bulk = wireBulkActions<Row>({
    buttons: () => undefined,
    dialogs: () => undefined,
    key: (item) => `${item.repo}#${item.number}`,
    say: () => {},
    notify: () => {},
    quietly: (send) => send(),
    focusElsewhere: () => {},
    redraw: () => {},
    finished: () => {},
    forges: () => [],
    locks: {
      update: () => locks.update,
      rerun: () => locks.rerun,
      renovate: () => locks.renovate,
      dependabot: () => locks.dependabot,
    },
    queue: undefined,
    rebase: {
      requested: () => false,
      askDependabot: never as never,
      askRenovate: never as never,
    },
    update: {
      updating: () => false,
      controlsHidden: () => false,
      ask: never as never,
      refresh: () => {},
    },
    rerun: {
      lockReason: () => undefined,
      queued: () => false,
      requesting: () => false,
      probe: never as never,
      ask: never as never,
    },
    ...over,
  });
  return { bulk, locks };
}

describe('wireBulkActions', () => {
  test('builds without reading any dependency', () => {
    const reads: string[] = [];
    const lazy = (name: string) => () => {
      reads.push(name);
      return {};
    };
    wire({
      locks: {
        update: lazy('update'),
        rerun: lazy('rerun'),
        renovate: lazy('renovate'),
        dependabot: lazy('dependabot'),
      },
      forges: () => {
        reads.push('forges');
        return [];
      },
    });
    expect(reads).toEqual([]);
  });

  test('returns the bulk actions the page presses and feeds rows', () => {
    const { bulk } = wire();
    expect(typeof bulk.press).toBe('function');
    expect(typeof bulk.draw).toBe('function');
    bulk.setRows([row(1)]);
  });
});
