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
import type { Schema } from '../../data/api.js';
import { pageSwitchLabel } from '../../data/auto-update';
import {
  bulkHeldLine,
  bulkRefusalLine,
  bulkRequestSummary,
  bulkRerunSummary,
  turnedOnLine,
} from '../../data/bulk-copy';
import { createBulkRun, type Pace, runBulk } from '../../data/bulk-run';
import { type RateLimit, rateLimitSeverity } from '../../data/rate-limit';
import {
  chosenRows,
  showUpdateAll,
  type UpdateRow,
  updateAllLabel,
  updateAllPlan,
  progressLabel as updateProgressLabel,
} from '../../data/update-all';
import type { QueuedActionItem } from '../../data/wire';
import type { NoticeInput } from '../../feedback';
import {
  type Probe,
  type ProbeAnswer,
  type RerunPlan,
  type RerunRow,
  rerunAllLabel,
  rerunAllPlan,
  rerunProgressLabel,
  showRerunAll,
} from '../../rerun-all';
import type { StripChip } from '../../ui/strip-chip';

export type BulkKind = 'update' | 'rebase' | 'rerun';

// How many rerun checks are out at once, over all forges. A check is a read,
// but it costs the forge several requests, and GitHub asks for requests one at
// a time to stay clear of its secondary limits, so this stays low.
// https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api
const PROBE_WIDTH = 4;

const RATE_LIMITED_PROBE = 'The forge is rate limited. Try again later.';

// For a press whose dialog's chunk never arrived (#8830).
export const OPEN_FAILED = "Couldn't open. Reload the page.";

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
  // The page keeps itself up to date: the switch that says so stands where the
  // button was (#8611).
  kept?: boolean;
};

// The two bulk actions that can be chosen once or kept on.
export type KeepKind = 'update' | 'rebase';

// What the dialog's "Keep" choice runs.
export type KeepOffer = {
  // False where the server didn't take it.
  save: () => Promise<boolean>;
  // Called once the dialog has closed on a save that held.
  done: () => void;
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
  // Puts focus on whatever stands where the action's button does.
  focus: (kind: KeepKind) => void;
};

type Dialogs<Row extends BulkRow> = {
  focusSummary: (kind: BulkKind) => void;
  openRebaseAll: (
    plan: ReturnType<typeof rebaseAllPlan<Row>>,
    onconfirm: () => void,
    keep: KeepOffer,
  ) => void;
  openUpdateAll: (
    rows: readonly Row[],
    onconfirm: (shown: Row[], unticked: Row[]) => void,
    keep: KeepOffer,
  ) => void;
  // What to wait for while the dialogs are still being fetched.
  ready?: () => Promise<void> | undefined;
  // Shows or hides the line above the rows that says their switches are locked.
  keptLine: (kind: KeepKind, on: boolean) => void;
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
  // The page-wide setting behind "Keep updating" and "Keep rebasing".
  keep: {
    on: (kind: KeepKind) => boolean;
    // How many pull requests the page lists, whatever the filters show.
    listed: () => number;
    // False where the server didn't take it. Turning rebasing on also
    // answers with what it found behind.
    save: (
      kind: KeepKind,
      on: boolean,
    ) => Promise<boolean | Schema<'PageAutoUpdateOutcome'>>;
  };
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
    probe: (item: Row) => Promise<ProbeAnswer>;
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

  // ---- Keep updating and keep rebasing (#8611) ----

  // A turn off that is out, and one the server refused.
  const turning = { update: false, rebase: false };
  const refusedOff = { update: false, rebase: false };
  const redrawKept = (kind: KeepKind) =>
    kind === 'update' ? drawUpdate() : drawRebase();

  async function save(kind: KeepKind, on: boolean) {
    const saved = await page.keep.save(kind, on);
    redrawKept(kind);
    if (typeof saved === 'object')
      page.say(kind, turnedOnLine(saved, rebasePlan().behind));
    return saved !== false;
  }

  const keepOffer = (kind: KeepKind): KeepOffer => ({
    save: () => save(kind, true),
    done: () => {
      redrawKept(kind);
      page.buttons()?.focus(kind);
    },
  });

  async function turnOff(kind: KeepKind) {
    if (turning[kind]) return;
    // What turning it on said, or an earlier refusal, is over.
    page.say(kind, '');
    turning[kind] = true;
    redrawKept(kind);
    const ok = (await page.keep.save(kind, false)) !== false;
    turning[kind] = false;
    refusedOff[kind] = !ok;
    redrawKept(kind);
    const name = pageSwitchLabel(kind === 'rebase');
    if (!ok) page.say(kind, `Couldn't turn off ${name}. It's still on.`);
  }

  // What the header draws of the setting. A run in progress keeps its button,
  // where the progress is counted.
  function keptState(kind: KeepKind) {
    const on = page.keep.on(kind);
    page.dialogs()?.keptLine(kind, on);
    return {
      kept: on && !runs[kind].active(),
      busy: runs[kind].active() || turning[kind],
    };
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
    const { kept, busy } = keptState('rebase');
    button('rebase', {
      show:
        showRebaseAll(plan, runs.rebase.active()) ||
        kept ||
        page.keep.listed() > 0,
      label: run
        ? rebaseProgressLabel(run.done, run.total)
        : rebaseAllLabel(asking),
      pending: busy,
      busy,
      kept,
    });
    summariseRebase(plan);
  }

  // The line under the Rebase all button: how far behind, and why some are
  // left out.
  function summariseRebase(plan: ReturnType<typeof rebasePlan>) {
    const asking = plan.eligible.length;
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
    if (runs.rebase.active()) return;
    if (page.keep.on('rebase')) return void turnOff('rebase');
    page
      .dialogs()
      ?.openRebaseAll(
        rebasePlan(),
        () => void runRebase(),
        keepOffer('rebase'),
      );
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
    const { kept, busy } = keptState('update');
    button(
      'update',
      {
        show:
          showUpdateAll(plan, runs.update.active()) ||
          kept ||
          page.keep.listed() > 0,
        label: run
          ? updateProgressLabel(run.done, run.total)
          : updateAllLabel(plan.eligible.length),
        pending: busy,
        busy,
        kept,
      },
      updateSummed ? () => page.dialogs()?.focusSummary('update') : undefined,
    );
  }

  function openUpdate() {
    if (runs.update.active()) return;
    if (page.keep.on('update')) return void turnOff('update');
    page
      .dialogs()
      ?.openUpdateAll(
        updatePlan().eligible,
        (shown, unticked) => void runUpdate(shown, unticked),
        keepOffer('update'),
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
  // pressed, a few rows at a time, and remembered until the row's updatedAt
  // moves.

  // Bumped each time the dialog closes, so a probe pass stops with it.
  let round = 0;
  const probes = new Map<string, Probe>();
  const probeKey = (item: Row) => `${page.key(item)}@${item.updatedAt}`;
  // Forges that answered a check with a rate limit, until the dialog closes.
  const limited = new Set<string>();

  function rerunPlan() {
    return rerunAllPlan(rows, {
      probe: (item) => probes.get(probeKey(item)),
      // A forge with no rerun route lists the action blocked, which the plan
      // reads before it asks this.
      lockReason: (forge, item) =>
        page.rerun.lockReason(forge, item) ??
        (limited.has(forge) ? RATE_LIMITED_PROBE : undefined),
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
    limited.clear();
    for (const [key, answer] of probes)
      if ('unknown' in answer) probes.delete(key);
    drawRerun();
  }

  // A failed probe is kept only while the dialog is open (the row is left in,
  // and the forge decides). It is dropped when the dialog closes, so the next
  // press asks again.
  function rememberProbe(item: Row, answer: ProbeAnswer, stillOpen: boolean) {
    if ('rateLimited' in answer) {
      if (stillOpen) limited.add(item.forge);
    } else if (stillOpen || !('unknown' in answer))
      probes.set(probeKey(item), answer);
  }

  // Waits only while the dialogs are on their way: a press on a drawn one
  // opens it at once.
  function openRerun() {
    const loading = page.dialogs()?.ready?.();
    if (!loading) return void checkRerun();
    void loading.then(checkRerun, () => page.say('rerun', OPEN_FAILED));
  }

  async function checkRerun() {
    const dialog = page.dialogs()?.rerunDialog();
    if (!dialog || dialog.isOpen() || runs.rerun.active()) return;
    const first = rerunPlan();
    // With nothing that can run the dialog still opens, to say why.
    if (first.failing === 0) return;
    dialog.showChecking(rerunClosed);
    const opened = round;
    const total = first.checking.length;
    const asked = new Set<string>();
    let answered = 0;
    const progress = () => {
      const at = Math.min(answered + 1, total);
      if (total > 0) dialog.progress(`Checking ${at} of ${total}.`);
    };
    // Takes the next row nobody has asked about, until there is none. A rate
    // limited forge's rows leave the plan's list, so they are never taken.
    const ask = async () => {
      while (opened === round) {
        const next = rerunPlan().checking.find(
          (item) => !asked.has(probeKey(item)),
        );
        if (!next) return;
        asked.add(probeKey(next));
        const answer = await page.rerun.probe(next);
        rememberProbe(next, answer, opened === round);
        // The dialog closed while this was out; the count may have moved.
        if (opened !== round) return drawRerun();
        answered++;
        progress();
      }
    };
    progress();
    await Promise.all(Array.from({ length: PROBE_WIDTH }, ask));
    if (opened !== round) return;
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
    rerun: openRerun,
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
