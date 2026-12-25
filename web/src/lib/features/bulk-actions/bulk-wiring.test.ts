/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { type BulkWiring, wireBulkActions } from './bulk-wiring';

// The wiring with the page stood in for: each lock is read from the map its
// action leaves it in, and nothing is read before a run asks.

type Row = Parameters<ReturnType<typeof wireBulkActions>['setRows']>[0][number];

const row = (number: number, actions: string[] = []): Row =>
  ({
    forge: 'github',
    repo: 'o/r',
    number,
    title: 't',
    updatedAt: '2026-01-01',
    outOfDate: true,
    failingCi: true,
    allowedActions: actions.map((action) => ({ action })),
  }) as unknown as Row;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

type Lock = { phase?: string; reason?: string; code?: string };

function wire(over: Partial<BulkWiring<Row>> = {}) {
  const locks = {
    update: {} as Record<string, Lock>,
    rerun: {} as Record<string, Lock>,
    renovate: {} as Record<string, Lock>,
    dependabot: {} as Record<string, Lock>,
  };
  const asked: string[] = [];
  const drawn: Record<string, string> = {};
  const confirm: {
    rebase?: () => void;
    update?: () => void;
    rerun?: () => void;
  } = {};
  const requesting = new Set<number>();
  const said: string[] = [];
  const bulk = wireBulkActions<Row>({
    buttons: () => ({
      has: () => true,
      draw: (kind, state) => {
        drawn[kind] = state.label;
      },
      summarise: () => {},
      focus: () => {},
    }),
    dialogs: () =>
      ({
        focusSummary: () => {},
        keptLine: () => {},
        openRebaseAll: (_lines: unknown, yes: () => void) => {
          confirm.rebase = yes;
        },
        openUpdateAll: (
          rows: Row[],
          yes: (all: Row[], chosen: Row[]) => void,
        ) => {
          confirm.update = () => yes([...rows], [rows[0] as Row]);
        },
        rerunDialog: () => ({
          isOpen: () => false,
          showChecking: () => {},
          progress: () => {},
          showPlan: (_plan: unknown, yes: () => void) => {
            confirm.rerun = yes;
          },
          showResult: () => {},
        }),
      }) as never,
    key: (item) => `${item.repo}#${item.number}`,
    say: (_kind, line) => {
      if (line) said.push(line);
    },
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
    queue: async (rows) => rows.map(() => false),
    keep: {
      on: () => false,
      listed: () => 0,
      save: async () => true,
    },
    rebase: {
      requested: () => false,
      askDependabot: async (item) => {
        asked.push(`dependabot ${item.number}`);
        return true;
      },
      askRenovate: async (item) => {
        asked.push(`renovate ${item.number}`);
        return true;
      },
    },
    update: {
      updating: () => false,
      controlsHidden: () => false,
      ask: async (item) => {
        asked.push(`update ${item.number}`);
        return true;
      },
      refresh: () => {},
    },
    rerun: {
      lockReason: () => undefined,
      queued: () => false,
      requesting: (item) => requesting.has(item.number),
      probe: async () => ({ rerunnable: true }),
      ask: async (item) => {
        asked.push(`rerun ${item.number}`);
        return null;
      },
    },
    ...over,
  });
  return { bulk, locks, asked, drawn, confirm, requesting, said };
}

const REBASE = ['dependabot_rebase', 'renovate_rebase'];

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

  test('Rebase all asks Dependabot for its rows and Renovate for the rest', async () => {
    const t = wire();
    t.bulk.setRows([
      row(1, ['dependabot_rebase']),
      row(2, ['renovate_rebase']),
    ]);
    t.bulk.press('rebase');
    t.confirm.rebase?.();
    await settle();
    expect([...t.asked].sort()).toEqual(['dependabot 1', 'renovate 2']);
  });

  test('a row locked in the update map is not updated', async () => {
    const t = wire();
    t.locks.update['o/r#2'] = { phase: 'locked', reason: 'no' };
    t.locks.rerun['o/r#3'] = { phase: 'locked', reason: 'no' };
    // Row 1 is the one the dialog leaves out.
    t.bulk.setRows([1, 2, 3, 4].map((n) => row(n, ['update_branch'])));
    t.bulk.press('update');
    t.confirm.update?.();
    await settle();
    expect(t.asked).toEqual(['update 3', 'update 4']);
  });

  test('a rebase lock in the Renovate or the Dependabot map skips the row', async () => {
    const t = wire();
    t.locks.renovate['o/r#1'] = { phase: 'locked', reason: 'no' };
    t.locks.dependabot['o/r#2:rebase'] = { phase: 'locked', reason: 'no' };
    // A lock on another Dependabot action, or in the update map, is no bar.
    t.locks.dependabot['o/r#3:recreate'] = { phase: 'locked', reason: 'no' };
    t.locks.update['o/r#4'] = { phase: 'locked', reason: 'no' };
    t.bulk.setRows([
      row(1, REBASE),
      row(2, REBASE),
      row(3, REBASE),
      row(4, REBASE),
    ]);
    t.bulk.press('rebase');
    t.confirm.rebase?.();
    await settle();
    expect([...t.asked].sort()).toEqual(['dependabot 3', 'dependabot 4']);
  });

  test('a rate limit in the rerun map is what a refused rerun is told by', async () => {
    const asked: string[] = [];
    const t = wire({
      rerun: {
        lockReason: () => undefined,
        queued: () => false,
        requesting: () => false,
        probe: async () => ({ rerunnable: true }),
        ask: async (item) => {
          asked.push(`rerun ${item.number}`);
          return 'slow down';
        },
      },
    });
    t.locks.rerun['o/r#1'] = { code: 'rate_limited' };
    t.locks.update['o/r#3'] = { code: 'rate_limited' };
    t.bulk.setRows([1, 2, 3, 4].map((n) => row(n, ['rerun_checks'])));
    t.bulk.press('rerun');
    await settle();
    t.confirm.rerun?.();
    await settle();
    // Rows 1 and 2 go out together and row 1's refusal reads as the rate
    // limit, so the run stops there. The update map's lock on row 3 is no bar.
    expect(asked).toEqual(['rerun 1', 'rerun 2']);
  });

  test('a rerun still being asked for counts as queued', () => {
    const t = wire();
    t.bulk.setRows([row(1, ['rerun_checks']), row(2, ['rerun_checks'])]);
    t.bulk.draw();
    expect(t.drawn.rerun).toBe('Rerun failed checks (2)');
    t.requesting.add(1);
    t.bulk.draw();
    expect(t.drawn.rerun).toBe('Rerun failed checks (1)');
  });

  test('the REST budget is read from forges() when a run asks', async () => {
    let spent = false;
    const t = wire({
      forges: () => [
        {
          forge: 'github',
          rateLimits: [
            {
              name: 'rest',
              limit: 5000,
              remaining: spent ? 0 : 5000,
              resetsAt: '2999-01-01T00:00:00Z',
            },
          ],
        },
      ],
    } as Partial<BulkWiring<Row>>);
    // Row 1 is the one the dialog leaves out; row 2 would be sent.
    t.bulk.setRows([1, 2].map((n) => row(n, ['update_branch'])));
    spent = true;
    t.bulk.press('update');
    t.confirm.update?.();
    await settle();
    expect(t.asked).toEqual([]);
  });
});
