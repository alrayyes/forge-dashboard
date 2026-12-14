// What the header's bulk buttons do: Update all, Rebase all and Rerun failed
// checks (#5182). It keeps the listed rows and each action's run, tells the
// buttons what to show and runs what their dialogs confirm. The page passes
// what only it knows: the rows' state, and the per-row action each run goes
// through, so a failure shows on its row with that row's retry.

import {
  type Bot,
  leftOutLine,
  type RebaseRow,
  rebaseAllLabel,
  rebaseAllPlan,
  progressLabel as rebaseProgressLabel,
  showRebaseAll,
  summaryLine,
} from '../../bot-rebase-all';
import {
  bulkHeldLine,
  bulkRefusalLine,
  bulkRequestSummary,
  bulkRerunSummary,
} from '../../bulk-copy';
import { createBulkRun, type Pace, runBulk } from '../../bulk-run';
import type { QueuedActionItem } from '../../data/wire';
import type { NoticeInput } from '../../feedback';
import { type RateLimit, rateLimitSeverity } from '../../rate-limit';
import {
  type Probe,
  type RerunPlan,
  type RerunRow,
  rerunAllLabel,
  rerunAllPlan,
  rerunProgressLabel,
  showRerunAll,
} from '../../rerun-all';
import type { StripChip } from '../../strip-chip';
import {
  chosenRows,
  showUpdateAll,
  type UpdateRow,
  updateAllLabel,
  updateAllPlan,
  progressLabel as updateProgressLabel,
} from '../../update-all';

export type BulkKind = 'update' | 'rebase' | 'rerun';

// What a refusal left on a row's action.
type RowLock = { phase?: string; reason?: string; code?: string };

// A row's answer when the forge refused it as rate limited, apart from other
// refusals, so the run stops sending on that forge (#6603). The message is the
// refusal's own words.
type RateLimited = { rateLimited: true; message?: string };

const isRateLimited = (answer: unknown): answer is RateLimited =>
  typeof answer === 'object' && answer !== null && 'rateLimited' in answer;

export type BulkButtonState = {
  show: boolean;
  label: string;
  // Reads as unavailable, and a press does nothing.
  pending: boolean;
  busy: boolean;
};

// What Rebase all's button is described by.
export type RebaseSummary = {
  headline: string;
  reason: string;
  chips: (StripChip & { glyph?: 'behind' })[];
};

export type BulkRow = RebaseRow & RerunRow & UpdateRow & { updatedAt: string };

type Buttons = {
  // Whether this page draws the button.
  has: (kind: BulkKind) => boolean;
  draw: (
    kind: BulkKind,
    state: BulkButtonState,
    focusElsewhere: () => void,
  ) => void;
  summarise: (summary: RebaseSummary) => void;
};

type Dialogs<Row extends BulkRow> = {
  focusSummary: (kind: BulkKind) => void;
  openRebaseAll: (
    plan: ReturnType<typeof rebaseAllPlan<Row>>,
    onconfirm: () => void,
  ) => void;
  openUpdateAll: (
    rows: readonly Row[],
    onconfirm: (shown: Row[], unticked: Row[]) => void,
  ) => void;
  rerunDialog: () =>
    | {
        isOpen: () => boolean;
        showChecking: (onclose: () => void) => void;
        progress: (line: string) => void;
        showPlan: (plan: RerunPlan<Row>, onconfirm: () => void) => void;
        showResult: (
          line: string,
          refused: readonly string[],
          onclose: () => void,
        ) => void;
      }
    | undefined;
};

export type BulkPage<Row extends BulkRow> = {
  buttons: () => Buttons | undefined;
  dialogs: () => Dialogs<Row> | undefined;
  key: (item: Row) => string;
  // The status line each action speaks through.
  say: (kind: BulkKind, line: string) => void;
  // A notice that isn't about one pull request.
  notify: (notice: NoticeInput) => void;
  // Sends a run's row without that row's own toast.
  quietly: <T>(send: () => T) => T;
  // A forge's REST budget as the last snapshot has it, so a run can ease off
  // before it spends the last of it.
  budget?: (forge: string) => RateLimit | undefined;
  // Queues each row's action for the forge's reset, with one refresh and one
  // announcement for the lot; one answer per row, false where it can't be.
  queue?: (
    rows: { item: Row; action: QueuedActionItem['action'] }[],
  ) => Promise<boolean[]>;
  // What an action's last refusal left on a row: the lock's phase, its reason
  // and the refusal's code. A rate limit shows here before any snapshot does.
  lock: (kind: BulkKind, item: Row) => RowLock | undefined;
  // Takes focus off a button about to hide under it.
  focusElsewhere: () => void;
  // Redraws the board, keeping focus.
  redraw: () => void;
  rebase: {
    requested: (item: Row) => boolean;
    // False when the request was refused.
    ask: (item: Row, bot: Bot) => Promise<boolean>;
  };
  update: {
    updating: (item: Row) => boolean;
    controlsHidden: (item: Row) => boolean;
    ask: (item: Row) => Promise<boolean>;
    // Reads the board again, once for a whole run.
    refresh: () => void;
  };
  rerun: {
    lockReason: (forge: string, item?: Row) => string | undefined;
    queued: (item: Row) => boolean;
    probe: (item: Row) => Promise<Probe>;
    // The refusal's message, or null once the forge queued it.
    ask: (item: Row) => Promise<string | null>;
    // Draws the board once a run is over.
    finished: () => void;
  };
};

export function createBulkActions<Row extends BulkRow = BulkRow>(
  page: BulkPage<Row>,
) {
  // The rows the filters leave.
  let rows: Row[] = [];
  const runs = {
    update: createBulkRun(),
    rebase: createBulkRun(),
    rerun: createBulkRun(),
  };

  // The reason a refusal gave when it locked the row's action, or undefined.
  function rowLocked(kind: BulkKind, item: Row): string | undefined {
    const lock = page.lock(kind, item);
    return lock?.phase === 'locked' ? (lock.reason ?? '') : undefined;
  }

  // A row's answer, as RateLimited when the refusal behind it was the forge's
  // rate limit. A request that went through (true, or null for a rerun) never is.
  async function told<T extends boolean | string | null>(
    kind: BulkKind,
    item: Row,
    answer: Promise<T>,
  ): Promise<T | RateLimited> {
    const result = await answer;
    if (result === true || result === null) return result;
    if (page.lock(kind, item)?.code !== 'rate_limited') return result;
    return typeof result === 'string'
      ? { rateLimited: true, message: result }
      : { rateLimited: true };
  }

  // Read before each request. A forge that can't be asked, or whose budget is
  // spent, gets none and its rows are held; a budget running low goes one by one.
  function pace(forge: string): Pace {
    if (page.rerun.lockReason(forge)) return 'stop';
    const budget = page.budget?.(forge);
    const severity = budget ? rateLimitSeverity(budget) : 'ok';
    if (severity === 'exceeded') return 'stop';
    return severity === 'low' ? 'one' : 'go';
  }

  // Queues the rows a run held back, each with the action the run was for, and
  // words what happened to them. Without an action nothing is queued: a rerun
  // can't wait for the reset, so its held rows are only counted.
  async function settleHeld<T>(
    held: T[],
    row: (held: T) => Row,
    action?: (held: T) => QueuedActionItem['action'],
  ): Promise<string> {
    const answers = action
      ? ((await page.queue?.(
          held.map((h) => ({ item: row(h), action: action(h) })),
        )) ?? [])
      : [];
    const queued = answers.filter(Boolean).length;
    return bulkHeldLine(held.length, queued);
  }

  const joined = (...lines: string[]) => lines.filter(Boolean).join(' ');

  function button(
    kind: BulkKind,
    state: BulkButtonState,
    focusElsewhere = page.focusElsewhere,
  ) {
    page.buttons()?.draw(kind, state, focusElsewhere);
  }

  // ---- Rebase all, on the Bots page (#2859) ----

  function rebasePlan() {
    return rebaseAllPlan(rows, {
      requested: page.rebase.requested,
      // A refusal locked the row: the reason it gave (#5135).
      locked: (item) => rowLocked('rebase', item),
    });
  }

  function drawRebase() {
    if (!page.buttons()?.has('rebase')) return;
    const plan = rebasePlan();
    const asking = plan.eligible.length;
    const run = runs.rebase.current();
    button('rebase', {
      show: showRebaseAll(plan, runs.rebase.active()),
      label: run
        ? rebaseProgressLabel(run.done, run.total)
        : rebaseAllLabel(asking),
      pending: runs.rebase.active() || asking === 0,
      busy: runs.rebase.active(),
    });
    const reasons = [...plan.blockedReasons];
    if (plan.behind > 0 && asking === 0 && reasons.length === 0)
      reasons.push('None can be asked to rebase now.');
    page.buttons()?.summarise({
      headline: summaryLine(plan.behind, plan.total),
      reason:
        asking > 0 && plan.leftOut.length > 0
          ? leftOutLine(
              asking,
              plan.leftOut.map((l) => l.reason),
            )
          : reasons.join(' '),
      chips: [
        {
          text: `${plan.behind} out of date`,
          tone: plan.behind > 0 ? 'warn' : undefined,
          glyph: 'behind',
        },
        {
          text: `${plan.failing} failing`,
          tone: plan.failing > 0 ? 'bad' : undefined,
        },
      ],
    });
  }

  function openRebase() {
    const plan = rebasePlan();
    if (plan.eligible.length === 0) return;
    page.dialogs()?.openRebaseAll(plan, () => void runRebase());
  }

  // One after another, so a forge sees a steady trickle and not a burst.
  async function runRebase() {
    if (runs.rebase.active()) return;
    const { eligible } = rebasePlan();
    if (eligible.length === 0) return;
    // The last run's line goes, so the same words are said again.
    page.say('rebase', '');
    const run = await runBulk(runs.rebase, eligible, {
      forge: ({ item }) => item.forge,
      pace,
      limited: isRateLimited,
      key: ({ item }) => page.key(item),
      send: ({ item, bot }) => {
        const asked = page.quietly(() =>
          told('rebase', item, page.rebase.ask(item, bot)),
        );
        // The row and its dialog say it is being asked for.
        page.redraw();
        return asked;
      },
      changed: drawRebase,
    });
    if (!run) return;
    const failed =
      run.answers.filter((r) => r.answer !== true).length + run.failures.length;
    drawRebase();
    const held = await settleHeld(
      run.held,
      (h) => h.item,
      () => 'bot_rebase',
    );
    page.say(
      'rebase',
      joined(bulkRequestSummary('Rebase', run.total, failed), held),
    );
  }

  // ---- Update all, on the Pull requests page (#3011) ----
  // Each chosen row goes through the same Update branch a row has, so the
  // server's own refusal shows on that row of the board. Nothing shows while
  // no listed row can be updated.

  function updatePlan() {
    return updateAllPlan(rows, {
      updating: page.update.updating,
      // A refusal locked the row: it shows Retry, not Update branch (#5135).
      locked: (item) => rowLocked('update', item) !== undefined,
      // Rows that draw no Update branch are not offered either (#3971).
      controlsHidden: page.update.controlsHidden,
    });
  }

  // Set once a run has its line, which is then where focus belongs (#6189).
  let updateSummed = false;

  function drawUpdate() {
    if (!page.buttons()?.has('update')) return;
    const plan = updatePlan();
    const run = runs.update.current();
    button(
      'update',
      {
        show: showUpdateAll(plan, runs.update.active()),
        label: run
          ? updateProgressLabel(run.done, run.total)
          : updateAllLabel(plan.eligible.length),
        pending: runs.update.active(),
        busy: runs.update.active(),
      },
      updateSummed ? () => page.dialogs()?.focusSummary('update') : undefined,
    );
  }

  function openUpdate() {
    const { eligible } = updatePlan();
    if (runs.update.active() || eligible.length === 0) return;
    page
      .dialogs()
      ?.openUpdateAll(
        eligible,
        (shown, unticked) => void runUpdate(shown, unticked),
      );
  }

  // The plan is read again here, so a row the server stopped offering since
  // the dialog opened is left alone.
  async function runUpdate(shown: Row[], unticked: Row[]) {
    if (runs.update.active()) return;
    const chosen = chosenRows(
      shown,
      new Set(unticked.map(page.key)),
      page.key,
      updatePlan().eligible,
    );
    // The dialog closed itself on the yes. Progress lives on the header
    // button and a refusal on its own board row.
    if (chosen.length === 0) return;
    updateSummed = false;
    page.say('update', '');
    const run = await runBulk(runs.update, chosen, {
      forge: (item) => item.forge,
      pace,
      limited: isRateLimited,
      key: page.key,
      send: (item) => {
        const asked = page.quietly(() =>
          told('update', item, page.update.ask(item)),
        );
        // The row and its dialog say it is being asked for.
        page.redraw();
        return asked;
      },
      changed: drawUpdate,
    });
    if (!run) return;
    const failed =
      run.answers.filter((r) => r.answer !== true).length + run.failures.length;
    const held = await settleHeld(
      run.held,
      (h) => h,
      () => 'update_branch',
    );
    // Said before the draw, so there is a line to move focus to.
    page.say(
      'update',
      joined(bulkRequestSummary('Update', run.total, failed), held),
    );
    updateSummed = true;
    drawUpdate();
    // One catch-up for the whole run. The run is over, so nothing waits on it.
    if (failed < run.total) page.update.refresh();
  }

  // ---- Rerun failed checks, on the Pull requests and Bots pages (#3236) ----
  // The listed rows that fail are sorted before anything is sent. Whether a
  // failing row has a job a rerun can restart is the server's to say. Each
  // answer costs the forge REST calls, so it is asked only once the button is
  // pressed, one row at a time, and remembered until the row's updatedAt moves.

  // Bumped each time the dialog closes, so a probe pass stops with it.
  let round = 0;
  const probes = new Map<string, Probe>();
  const probeKey = (item: Row) => `${page.key(item)}@${item.updatedAt}`;

  function rerunPlan() {
    return rerunAllPlan(rows, {
      probe: (item) => probes.get(probeKey(item)),
      // A forge with no rerun route lists the action blocked, which the plan
      // reads before it asks this.
      lockReason: page.rerun.lockReason,
      queued: page.rerun.queued,
    });
  }

  function drawRerun() {
    if (!page.buttons()?.has('rerun')) return;
    const plan = rerunPlan();
    // Rows not asked about yet count: pressing the button asks.
    const ready = plan.eligible.length + plan.checking.length;
    const run = runs.rerun.current();
    button('rerun', {
      show: showRerunAll(
        plan,
        runs.rerun.active() || page.dialogs()?.rerunDialog()?.isOpen() === true,
      ),
      label: run
        ? rerunProgressLabel(run.done, run.total)
        : rerunAllLabel(ready),
      pending: runs.rerun.active(),
      busy: runs.rerun.active(),
    });
  }

  // The check stops with the dialog.
  function rerunClosed() {
    round++;
    for (const [key, answer] of probes)
      if ('unknown' in answer) probes.delete(key);
    drawRerun();
  }

  // A failed probe is kept only while the dialog is open (the row is left in,
  // and the forge decides). It is dropped when the dialog closes, so the next
  // press asks again.
  function rememberProbe(item: Row, answer: Probe, stillOpen: boolean) {
    if (stillOpen || !('unknown' in answer)) probes.set(probeKey(item), answer);
  }

  async function openRerun() {
    const dialog = page.dialogs()?.rerunDialog();
    if (!dialog || dialog.isOpen() || runs.rerun.active()) return;
    const first = rerunPlan();
    // With nothing that can run the dialog still opens, to say why.
    if (first.failing === 0) return;
    dialog.showChecking(rerunClosed);
    const opened = round;
    const total = first.checking.length;
    let asked = 0;
    for (;;) {
      const next = rerunPlan().checking[0];
      if (!next) break;
      asked++;
      dialog.progress(`Checking ${asked} of ${total}.`);
      const answer = await page.rerun.probe(next);
      rememberProbe(next, answer, opened === round);
      if (opened !== round) {
        // The dialog closed while this was out; the count may have moved.
        drawRerun();
        return;
      }
    }
    dialog.showPlan(rerunPlan(), () => void runRerun());
    drawRerun();
  }

  // A refusal is listed with its row in the dialog its notice opens, and the
  // row keeps its own retry.
  async function runRerun() {
    if (runs.rerun.active()) return;
    const { eligible } = rerunPlan();
    if (eligible.length === 0) return;
    page.say('rerun', '');
    const run = await runBulk(runs.rerun, eligible, {
      forge: (item) => item.forge,
      pace,
      limited: isRateLimited,
      key: page.key,
      send: (item) => told('rerun', item, page.rerun.ask(item)),
      changed: drawRerun,
    });
    if (!run) return;
    const refused = [
      ...run.answers.flatMap(({ item, answer }) =>
        answer === null
          ? []
          : [
              bulkRefusalLine(
                item,
                isRateLimited(answer)
                  ? (answer.message ?? 'the forge is rate limited')
                  : answer,
              ),
            ],
      ),
      ...run.failures.map(({ item }) =>
        bulkRefusalLine(item, 'the request failed'),
      ),
    ];
    page.rerun.finished();
    const held = await settleHeld(run.held, (h) => h);
    const line = joined(bulkRerunSummary(run.total, refused.length), held);
    page.say('rerun', line);
    if (refused.length === 0) return;
    // Nothing opens over what the reader moved on to (#6192).
    page.notify({
      title: 'Rerun failed checks',
      kind: 'error',
      message: line,
      action: {
        label: 'View details',
        run: () =>
          page.dialogs()?.rerunDialog()?.showResult(line, refused, rerunClosed),
      },
    });
  }

  const open = {
    update: openUpdate,
    rebase: openRebase,
    rerun: () => void openRerun(),
  };

  return {
    setRows(listed: Row[]) {
      rows = listed;
    },
    // The buttons count the rows still to be acted on.
    draw() {
      drawRebase();
      drawUpdate();
      drawRerun();
    },
    // A row asked for outside the run, so the run skips it.
    markSent(kind: BulkKind, key: string) {
      runs[kind].markSent(key);
    },
    press(kind: BulkKind) {
      open[kind]();
    },
  };
}
