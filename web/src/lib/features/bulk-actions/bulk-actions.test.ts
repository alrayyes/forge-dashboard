/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { NoticeInput } from '../../feedback';
import { type BulkKind, createBulkActions } from './bulk-actions';

// The bulk actions with the page stood in for: what each header button is told
// to show, what a press opens, and what a run asks for.

type Row = Parameters<
  ReturnType<typeof createBulkActions>['setRows']
>[0][number];

function row(number: number, over: Partial<Row> = {}): Row {
  return {
    forge: 'github',
    repo: 'o/r',
    number,
    title: `t${number}`,
    updatedAt: '2026-01-01',
    outOfDate: true,
    failingCi: true,
    allowedActions: [
      { action: 'update_branch' },
      { action: 'renovate_rebase' },
      { action: 'rerun_checks' },
    ] as Row['allowedActions'],
    ...over,
  };
}

function setup(kinds: BulkKind[] = ['update', 'rebase', 'rerun']) {
  const drawn: Partial<Record<BulkKind, { label: string; show: boolean }>> = {};
  const said: string[] = [];
  const asked: string[] = [];
  const confirm: Partial<Record<BulkKind, () => void>> = {};
  const results: (readonly string[])[] = [];
  let open = false;
  let closed = () => {};
  let headline = '';
  let refreshes = 0;
  let probes = 0;
  let refusal: string | null = null;
  const focused: string[] = [];
  const notices: NoticeInput[] = [];
  const bulk = createBulkActions<Row>({
    buttons: () => ({
      has: (kind) => kinds.includes(kind),
      draw: (kind, state, focusElsewhere) => {
        // The real button does this when it hides under focus.
        if (drawn[kind]?.show && !state.show) focusElsewhere();
        drawn[kind] = state;
      },
      summarise: (summary) => {
        headline = summary.headline;
      },
    }),
    dialogs: () => ({
      focusSummary: (kind) => {
        focused.push(`${kind} summary: ${said.at(-1)}`);
      },
      openRebaseAll: (_lines, yes) => {
        confirm.rebase = yes;
      },
      openUpdateAll: (rows, yes) => {
        confirm.update = () => yes([...rows], [rows[0] as (typeof rows)[0]]);
      },
      rerunDialog: () => ({
        isOpen: () => open,
        showChecking: (onclose) => {
          open = true;
          closed = onclose;
        },
        progress: () => {},
        showPlan: (_plan, yes) => {
          confirm.rerun = () => {
            open = false;
            yes();
          };
        },
        showResult: (_line, refused) => {
          results.push(refused);
        },
      }),
    }),
    key: (item) => `${item.repo}#${item.number}`,
    say: (_kind, line) => {
      if (line) said.push(line);
    },
    quietly: (send) => send(),
    notify: (notice) => {
      notices.push(notice);
    },
    focusElsewhere: () => {
      focused.push('filters');
    },
    redraw: () => {},
    rebase: {
      requested: () => false,
      locked: () => undefined,
      ask: async (item, bot) => {
        asked.push(`${bot} ${item.number}`);
        return true;
      },
    },
    update: {
      updating: () => false,
      locked: () => false,
      controlsHidden: () => false,
      ask: async (item) => {
        asked.push(`update ${item.number}`);
        return true;
      },
      refresh: () => {
        refreshes++;
      },
    },
    rerun: {
      lockReason: () => undefined,
      finished: () => {},
      queued: () => false,
      probe: async () => {
        probes++;
        return { rerunnable: true };
      },
      ask: async (item) => {
        asked.push(`rerun ${item.number}`);
        return refusal;
      },
    },
  });
  return {
    focused,
    notices,
    bulk,
    drawn,
    said,
    asked,
    confirm,
    results,
    headline: () => headline,
    refreshes: () => refreshes,
    probes: () => probes,
    refuse: (why: string) => {
      refusal = why;
    },
    close: () => {
      open = false;
      closed();
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('bulk actions', () => {
  test('counts the listed rows on each button', () => {
    const t = setup();
    t.bulk.setRows([row(1), row(2)]);
    t.bulk.draw();
    expect(t.drawn.update?.label).toBe('Update all (2)');
    expect(t.drawn.rebase?.label).toBe('Rebase all (2)');
    expect(t.drawn.rerun?.label).toBe('Rerun failed checks (2)');
    expect(t.headline()).toBe('2 of 2 are out of date.');
  });

  test('draws only the buttons the page has', () => {
    const t = setup(['rerun']);
    t.bulk.setRows([row(1)]);
    t.bulk.draw();
    expect(Object.keys(t.drawn)).toEqual(['rerun']);
  });

  test('Rebase all asks each bot in turn and says what it asked', async () => {
    const t = setup();
    t.bulk.setRows([row(1), row(2)]);
    t.bulk.press('rebase');
    t.confirm.rebase?.();
    await settle();
    expect(t.asked).toEqual(['renovate 1', 'renovate 2']);
    expect(t.said).toEqual(['Rebase requested for 2.']);
  });

  test('Update all leaves the unticked row and refreshes once', async () => {
    const t = setup();
    t.bulk.setRows([row(1), row(2), row(3)]);
    t.bulk.press('update');
    t.confirm.update?.();
    await settle();
    expect(t.asked).toEqual(['update 2', 'update 3']);
    expect(t.refreshes()).toBe(1);
    expect(t.said).toEqual(['Update requested for 2.']);
  });

  test('a finished Update all leaves focus on its summary', async () => {
    const t = setup(['update']);
    t.bulk.setRows([row(1), row(2)]);
    t.bulk.draw();
    t.bulk.press('update');
    t.confirm.update?.();
    // By the time the run ends the server offers nothing more.
    t.bulk.setRows([]);
    await settle();
    expect(t.focused).toEqual(['update summary: Update requested for 1.']);
  });

  test('a row asked for by hand during a run is not asked again', async () => {
    const t = setup();
    t.bulk.setRows([row(1), row(2)]);
    t.bulk.press('rebase');
    t.confirm.rebase?.();
    t.bulk.markSent('rebase', 'o/r#2');
    await settle();
    expect(t.asked).toEqual(['renovate 1']);
    expect(t.said).toEqual(['Rebase requested for 1.']);
  });

  test('Rerun checks each row once, then lists refusals', async () => {
    const t = setup();
    t.refuse('no');
    t.bulk.setRows([row(1)]);
    t.bulk.press('rerun');
    await settle();
    t.confirm.rerun?.();
    await settle();
    expect(t.asked).toEqual(['rerun 1']);
    // No dialog by itself: a notice that stays, and opens it on request.
    expect(t.results).toEqual([]);
    expect(t.notices.map((n) => [n.kind, n.message, n.action?.label])).toEqual([
      ['error', 'Rerun queued for 0 of 1. 1 refused.', 'View details'],
    ]);
    t.notices[0]?.action?.run();
    expect(t.results).toEqual([['o/r #1: no']]);
    t.close();
    t.bulk.press('rerun');
    await settle();
    expect(t.probes()).toBe(1);
  });
});
