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
      { action: 'bot_rebase' },
      { action: 'rerun_checks' },
    ] as Row['allowedActions'],
    ...over,
  };
}

function setup(
  kinds: BulkKind[] = ['update', 'rebase', 'rerun'],
  forge: {
    locked?: boolean;
    // Called as a rerun is asked for, to let the forge's state move mid-run.
    onRerun?: () => void;
    budget?: { limit: number; remaining: number; resetsAt: string };
    // The refusal of this row number is for the rate limit, as the lock says.
    limitedAt?: number;
    // What the refusal behind a false answer left on the row.
    code?: string;
    // What the server says when asked whether a row has a job to restart.
    probe?: (number: number) => Promise<{ unknown: true }>;
  } = {},
) {
  const queuedRows: number[] = [];
  let queueCalls = 0;
  const unqueueable = new Set<number>();
  const queuedActions: string[] = [];
  let inFlight = 0;
  let widest = 0;
  const drawn: Partial<Record<BulkKind, { label: string; show: boolean }>> = {};
  const said: string[] = [];
  const asked: string[] = [];
  // The rows a refusal has locked, which the lock reads only after the ask.
  const refused = new Set<number>();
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
    budget: () => forge.budget,
    queue: async (rows) => {
      queueCalls++;
      for (const { item, action } of rows) {
        queuedRows.push(item.number);
        queuedActions.push(`${action} ${item.number}`);
      }
      return rows.map(({ item }) => !unqueueable.has(item.number));
    },
    lock: (_kind, item) =>
      refused.has(item.number)
        ? { phase: 'locked', code: forge.code ?? 'rate_limited' }
        : undefined,
    rebase: {
      requested: () => false,
      ask: async (item, bot) => {
        asked.push(`${bot} ${item.number}`);
        if (item.number === forge.limitedAt) refused.add(item.number);
        return item.number !== forge.limitedAt;
      },
    },
    update: {
      updating: () => false,
      controlsHidden: () => false,
      ask: async (item) => {
        asked.push(`update ${item.number}`);
        inFlight++;
        widest = Math.max(widest, inFlight);
        await Promise.resolve();
        inFlight--;
        if (item.number === forge.limitedAt) refused.add(item.number);
        return item.number !== forge.limitedAt;
      },
      refresh: () => {
        refreshes++;
      },
    },
    rerun: {
      lockReason: () => (forge.locked ? 'rate limited' : undefined),
      finished: () => {},
      queued: () => false,
      probe: async (item) => {
        probes++;
        return forge.probe?.(item.number) ?? { rerunnable: true };
      },
      ask: async (item) => {
        asked.push(`rerun ${item.number}`);
        forge.onRerun?.();
        return refusal;
      },
    },
  });
  return {
    focused,
    notices,
    queuedRows,
    queueCalls: () => queueCalls,
    unqueueable,
    queuedActions,
    widest: () => widest,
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
    // Rows 1 and 2 are in flight at once, so row 3 is the one still waiting.
    t.bulk.setRows([row(1), row(2), row(3)]);
    t.bulk.press('rebase');
    t.confirm.rebase?.();
    t.bulk.markSent('rebase', 'o/r#3');
    await settle();
    expect(t.asked).toEqual(['renovate 1', 'renovate 2']);
    expect(t.said).toEqual(['Rebase requested for 2.']);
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

describe('the rerun check behind the dialog', () => {
  test('with nothing failing the dialog stays shut and asks nothing', async () => {
    const t = setup(['rerun']);
    t.bulk.setRows([row(1, { failingCi: false })]);
    t.bulk.press('rerun');
    await settle();
    expect(t.probes()).toBe(0);
    expect(t.confirm.rerun).toBeUndefined();
  });

  test('closing the dialog stops the check, and the unknown answer is asked again', async () => {
    let answer = () => {};
    const probed: number[] = [];
    const t = setup(['rerun'], {
      probe: (number) => {
        probed.push(number);
        return new Promise((resolve) => {
          answer = () => resolve({ unknown: true });
        });
      },
    });
    t.bulk.setRows([row(1), row(2)]);
    t.bulk.press('rerun');
    t.close();
    answer();
    await settle();
    expect(probed).toEqual([1]);
    expect(t.confirm.rerun).toBeUndefined();
    t.bulk.press('rerun');
    await settle();
    // The first row again: nothing was kept from the closed dialog.
    expect(probed).toEqual([1, 1]);
  });
});

describe('bulk actions and the forge limits', () => {
  test('Update all runs a few rows side by side, never more than the width', async () => {
    const t = setup(['update']);
    t.bulk.setRows([row(1), row(2), row(3), row(4), row(5), row(6)]);
    t.bulk.press('update');
    t.confirm.update?.();
    await settle();
    await new Promise((r) => setTimeout(r, 30));
    expect(t.asked.length).toBe(5);
    expect(t.widest()).toBe(2);
    expect(t.said).toEqual(['Update requested for 5.']);
  });

  test('a rate limited forge gets no request, and its rows are queued', async () => {
    const t = setup(['update'], { locked: true });
    t.bulk.setRows([row(1), row(2), row(3)]);
    t.bulk.press('update');
    t.confirm.update?.();
    await settle();
    expect(t.asked).toEqual([]);
    expect(t.queuedRows).toEqual([2, 3]);
    expect(t.queueCalls()).toBe(1);
    expect(t.said).toEqual([
      'Update requested for 0. 2 left for the rate limit reset, queued.',
    ]);
  });

  test('a held row the server refuses to queue is counted as not queued', async () => {
    const t = setup(['update'], { locked: true });
    t.unqueueable.add(3);
    t.bulk.setRows([row(1), row(2), row(3)]);
    t.bulk.press('update');
    t.confirm.update?.();
    await settle();
    expect(t.said).toEqual([
      "Update requested for 0. 2 not sent: the forge can't be asked or its rate limit is spent. 1 queued for its reset.",
    ]);
  });

  test('a budget running low keeps the run to one request at a time', async () => {
    const t = setup(['update'], {
      budget: { limit: 5000, remaining: 100, resetsAt: '2999-01-01T00:00:00Z' },
    });
    t.bulk.setRows([row(1), row(2), row(3), row(4)]);
    t.bulk.press('update');
    t.confirm.update?.();
    await new Promise((r) => setTimeout(r, 40));
    expect(t.asked.length).toBe(3);
    expect(t.widest()).toBe(1);
  });

  test('a rate limited answer mid-run holds and queues the unsent rows', async () => {
    // The snapshot's budget still reads healthy: only the answer says stop.
    const t = setup(['update'], { limitedAt: 2 });
    // The first row is left out by the dialog stand-in: 2 to 4 are chosen.
    t.bulk.setRows([row(1), row(2), row(3), row(4)]);
    t.bulk.press('update');
    t.confirm.update?.();
    await settle();
    // 2 and 3 went out together; 4 never starts and is queued.
    expect(t.asked).toEqual(['update 2', 'update 3']);
    expect(t.queuedRows).toEqual([4]);
  });

  test('Rebase all queues the bot rebase of each row, not Update branch', async () => {
    const t = setup(['rebase'], { locked: true });
    t.bulk.setRows([
      row(1),
      row(2, {
        allowedActions: [
          { action: 'update_branch' },
          { action: 'bot_rebase' },
          { action: 'bot_recreate' },
        ] as Row['allowedActions'],
      }),
    ]);
    t.bulk.press('rebase');
    t.confirm.rebase?.();
    await settle();
    expect(t.asked).toEqual([]);
    // Whatever the row's bot, never the update_branch it may also offer.
    expect(t.queuedActions).toEqual(['bot_rebase 1', 'bot_rebase 2']);
  });

  test('Rerun failed checks queues nothing for a held row and counts it', async () => {
    const forge = { locked: false, onRerun: () => {} };
    forge.onRerun = () => {
      // The forge refuses the first one, so the next starts never come.
      forge.locked = true;
    };
    const t = setup(['rerun'], forge);
    t.bulk.setRows([row(1), row(2), row(3), row(4)]);
    t.bulk.press('rerun');
    await settle();
    t.confirm.rerun?.();
    await settle();
    expect(t.asked).toEqual(['rerun 1', 'rerun 2']);
    expect(t.queuedActions).toEqual([]);
    expect(t.said.at(-1)).toContain("2 not sent: the forge can't be asked");
  });
});

describe('a refusal told apart for the rate limit', () => {
  test('Rebase all stops the forge on a rate limited refusal', async () => {
    const t = setup(['rebase'], { limitedAt: 1 });
    t.bulk.setRows([row(1), row(2), row(3), row(4)]);
    t.bulk.press('rebase');
    t.confirm.rebase?.();
    await settle();
    // 1 and 2 went out together; 3 and 4 never start and are queued.
    expect(t.asked).toEqual(['renovate 1', 'renovate 2']);
    expect(t.queuedRows).toEqual([3, 4]);
  });

  test('Rebase all stops the forge on a rate limited Dependabot refusal', async () => {
    const t = setup(['rebase'], { limitedAt: 1 });
    const dependabot = (n: number) =>
      row(n, {
        allowedActions: [
          { action: 'bot_rebase' },
          { action: 'bot_recreate' },
        ] as Row['allowedActions'],
      });
    t.bulk.setRows([
      dependabot(1),
      dependabot(2),
      dependabot(3),
      dependabot(4),
    ]);
    t.bulk.press('rebase');
    t.confirm.rebase?.();
    await settle();
    expect(t.asked).toEqual(['dependabot 1', 'dependabot 2']);
    expect(t.queuedActions).toEqual(['bot_rebase 3', 'bot_rebase 4']);
  });

  test('another refusal does not stop the run', async () => {
    const t = setup(['rebase'], { limitedAt: 1, code: 'permission' });
    t.bulk.setRows([row(1), row(2), row(3), row(4)]);
    t.bulk.press('rebase');
    t.confirm.rebase?.();
    await settle();
    await new Promise((r) => setTimeout(r, 30));
    expect(t.asked.length).toBe(4);
    expect(t.queuedRows).toEqual([]);
  });
});
