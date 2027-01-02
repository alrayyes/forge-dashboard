<script module lang="ts">
  import type { ApproveOffer } from "#lib/approve-run.js";
  // What a board hands the dialog to open it: a pull request, a bot's pull
  // request or a branch. The dialog owns the loading and error states, the
  // steps list, the live updates, the close and the way back to the opener; the
  // board owns what only it knows.
  export type PipelineTarget = {
    // The line under the title: "owner/repo#12", or "owner/repo · main".
    subtitle: string;
    // The pull request or branch whose job list the dialog follows on the
    // dashboard stream. The list is never part of a snapshot.
    subject: Subject;
    // The repository the checks belong to: where a job's log is read from.
    repo: RepoRef;
    // What the dialog says when the list is empty, and how it starts a failed
    // read's message (the reason follows).
    emptyText: string;
    errorText: string;
    // Where the run is on the forge, when the forge named one.
    runUrl?: string;
    // A failed branch's address for its failure, read as the row stands; see
    // footerRunLink.
    failureUrl?: () => string | undefined;
    forgeName?: string;
    // A line under the header's pill, read as the row stands: why a run that
    // is not going yet is not (no runner is online to take it). Handed the
    // header's pill, which follows the jobs the dialog lists.
    notice?: (pill: CiPillModel | null) => string | undefined;
    // The branch a main-branch dialog follows, named in a failed load's copy.
    branch?: string;
    // Live updates are paused: a new list waits until they are back.
    paused?: () => boolean;
    // The run's pill for the header, as the board's row draws it from these
    // checks and the run facts that came with them. Null or absent: no pill.
    pill?: (checks: Check[], runs: RunFacts[]) => CiPillModel | null;
    // The log excerpts a hover already read, and the reads left of the five.
    warm?: { excerpts: Record<string, string>; reads: ExcerptReads };
    // A job to scroll to and focus once the list arrives, by name. A name the
    // list lacks leaves the dialog as it opens.
    job?: string;
    // The control to give focus back to when the dialog closes.
    opener?: HTMLElement | null;
    // Runs after the dialog closed, whichever way it closed.
    onClose?: () => void;
    // A control drawn above the list, such as the pull request board's rerun
    // button. Drawn again whenever the checks change; `failed` says whether any
    // check failed or timed out.
    // The call is untracked, so the control must redraw itself when anything
    // else it reads changes (the Main branches page does, per stream message).
    // `runs` are the run facts that came with the checks, for a control that
    // folds them (the pull request board's pill).
    controls?: (
      failed: boolean,
      checks: Check[],
      runs: RunFacts[],
    ) => HTMLElement | null;
    // Offers Cancel run for each queued or running Actions run among the
    // checks. `allowed` is the board's own rule, read each time the checks
    // change: the pull request board passes whether the server offers
    // cancel_run, a branch has no such list and omits it.
    cancel?: { forge: string; fullName: string; allowed?: () => boolean };
    // The branch a workflow run by hand starts from.
    runRef?: string;
    // The workflow file Run a workflow starts on, such as a scheduled run's.
    runWorkflow?: string;
    // Offers Approve run for each run the server marks approvable.
    approve?: ApproveOffer;
  };
  // A list the stream doesn't carry, such as a scheduled run's jobs: the target
  // says where to read it instead of naming a subject.
  export type SourceTarget = Omit<PipelineTarget, "subject"> & {
    source: ChecksSource;
    // The source's own control above the list, such as a scheduled run's rerun.
    control?: {
      component: Component<SourceControlProps>;
      // The row as last read, so the control follows it while the dialog is
      // open; undefined once it is no longer listed.
      row: () => SourceControlProps["row"] | undefined;
      onQueued: () => void;
    };
  };
  type AnyTarget = PipelineTarget | SourceTarget;
  const subjectOf = (row: AnyTarget | null | undefined) =>
    row && "subject" in row ? row.subject : undefined;
  const sourceOf = (row: AnyTarget | null | undefined) =>
    row && "source" in row ? row.source : undefined;

  // Repositories whose token was refused permission to cancel, with the forge's
  // reason, kept for the page's life so the next dialog on that repository
  // doesn't offer a button it already knows will fail.
  const cancelLocks = new Map<string, { message: string; at: number }>();
  // A refused permission is remembered for this long. The token may be fixed
  // meanwhile, and the next try then simply works, so the lock is a short rest
  // and not a verdict.
  const LOCK_MS = 5 * 60_000;
  // Whether skipped checks show, remembered for the browser tab.
  const SKIPPED_KEY = "forge-dashboard:show-skipped-checks";
  const FOCUSABLE = "a[href], button, [tabindex]";
</script>

<script lang="ts">
  // The pipeline dialog for every board: the pull request and bot boards and
  // the Main branches page. The page calls open() from a row's pill. The dialog
  // watches its row's job list on the dashboard stream, and the server sends a
  // new one whenever the row's CI changes.
  import { type Component, onDestroy, tick, untrack } from "svelte";
  import {
    checkFeed,
    type ChecksHeading,
    type ChecksSource,
    type SourceControlProps,
    type SourceMessage,
    type RunFacts,
    type Subject,
  } from "#lib/check-feed.js";
  import CheckRunOutput from "#lib/dialogs/CheckRunOutput.svelte";
  import type CancelRunPicker from "./CancelRunPicker.svelte";
  import CiPill from "#lib/ui/CiPill.svelte";
  import DialogHeader from "#lib/ui/DialogHeader.svelte";
  import type { CiPillModel } from "#lib/ui/ci-pill-model.js";
  import CopyCheckLog from "#lib/dialogs/CopyCheckLog.svelte";
  import type { CopyFlow } from "#lib/copy-flow.svelte.js";
  import ExternalLinkIcon from "#lib/ui/ExternalLinkIcon.svelte";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { forgeLabelOf } from "#lib/data/forges.js";
  import LoadFailureActions from "#lib/LoadFailureActions.svelte";
  import { syncScrollRegion } from "#lib/ui/scroll-region.js";
  import { CHECK_GLYPHS } from "#lib/ui/check-glyphs.js";
  import { createSpeaker } from "#lib/dialogs/live-region.js";
  import {
    canCopyLog,
    checkControl,
    checkHint,
    checkLinkLabel,
    checkLinkText,
    type RepoRef,
  } from "#lib/run-log.js";
  import {
    activeRuns,
    cancelLocksRepo,
    cancelRun,
    runStopped,
    runLabel,
    type ActiveRun,
  } from "#lib/dialogs/cancel-run.js";
  import {
    CHECK_STATE_LABELS,
    checkGroupOf,
    checkRunKey,
    checkUnknownWord,
    checkState,
    checkDurationSeconds,
    formatCheckDuration,
    groupChecks,
    isBlocking,
    isUnfinished,
    footerRunLink,
    runLinkText,
    sharedNames,
    type Check,
  } from "#lib/data/pipeline-checks.js";
  import {
    excerptKey,
    fillExcerpts,
    newExcerptReads,
    type ExcerptReads,
    pickExcerptJobs,
  } from "#lib/dialogs/pipeline-excerpts.js";
  import {
    announceChange,
    checkKeys,
    keepOrder,
  } from "#lib/dialogs/pipeline-live.js";
  import { readKeptChecks } from "#lib/dialogs/pipeline-kept.js";
  import { createRunOffer } from "#lib/dialogs/run-offer.svelte.js";
  import { tabStorage } from "#lib/data/tab-storage.js";

  let dialog: HTMLDialogElement;
  let target = $state.raw<AnyTarget | null>(null);
  // What the newest read of a source says instead of the target's own words.
  let heading = $state.raw<Partial<ChecksHeading>>({});
  let phase = $state<"loading" | "ready" | "error">("loading");
  let checks = $state<Check[]>([]);
  // What the forge said about the runs the checks belong to, as last sent.
  let runFacts = $state.raw<RunFacts[]>([]);
  let message = $state("");
  // The approve buttons load with the first held run, which keeps them out of a
  // page's first load. Kept from then on, with what was said about each run.
  // No {#await}: it would pull Svelte's await runtime into that first load.
  type Approve = typeof import("#lib/features/pipeline/ApproveRuns.svelte");
  let ApproveRuns = $state.raw<Approve["default"]>();
  $effect(() => {
    if (ApproveRuns || !checks.some((c) => c.approvable)) return;
    import("#lib/features/pipeline/ApproveRuns.svelte").then(
      (module) => {
        ApproveRuns = module.default;
      },
      () => {
        staleNote = "Couldn't load the approve button. Reload to approve here.";
      },
    );
  });
  // Stops following the row's list.
  let unwatch: (() => void) | null = null;
  // A dialog that is removed while open (a route change, a story torn down)
  // stops listening, so a late answer does not land on a gone element.
  // A kept read still out would otherwise watch and draw after teardown, so
  // the open it belongs to is ended too.
  const offer = createRunOffer();
  const form = $derived(offer.form && offer.workflows ? offer.form : null);

  onDestroy(() => {
    // Ends the re-reads after a Cancel too.
    target = null;
    clearTimeout(settleTimer);
    clearTimeout(lockTimer);
    excerptRun++;
    unwatch?.();
    unwatch = null;
  });
  // The newest list that arrived while updates were paused, drawn on resume.
  let pending: SourceMessage | null = null;
  // A list asked for on purpose (a retry, a cancel's re-read) is drawn even
  // while updates are paused.
  let asked = false;
  // Updates are paused, or a read made for a change failed: the checks on
  // screen may be old.
  let staleNote = $state("");
  // The list on screen is the start the server built from the facts deliveries
  // gave while its read of the forge runs (#7891). It has no required flags or
  // failure excerpts, so the header says it is still loading and the complete
  // list replaces it in place.
  let partial = $state(false);
  // The one polite line a changed check earns.
  let announcement = $state("");
  const speak = createSpeaker((text) => {
    announcement = text;
  });

  // Forgejo's list carries no log excerpt, so a failed check shows at once with
  // its link and the excerpt is filled in as each read lands. Keyed by
  // excerptKey; `reads` keeps a check from being asked for twice and holds the
  // five reads of one open, retries included, and a new number stops reads
  // still waiting from an earlier open.
  let excerpts = $state<Record<string, string>>({});
  let reads = newExcerptReads();
  let excerptRun = 0;
  // Rows whose output panel is open and loaded, by row key. Their excerpt and
  // its copy button give way to the panel's own.
  let outputLoaded = $state<Record<string, boolean>>({});
  // Each row's excerpt copy flow, by row key, for the panel to report a copy
  // that was pressed while the output loaded (#3343).
  let excerptFlows = $state.raw<Record<string, CopyFlow>>({});

  let showSkipped = $state(false);
  // What the person last chose for the Passed group; until they choose, it
  // follows the run.
  let passedChoice = $state<boolean>();

  // Cancel run: one entry per run the person has started to cancel, by run id.
  // `confirm` waits for the second click, `cancelling` is the forge accepting,
  // `stalled` is the forge accepting but the run still going after the last
  // re-read, `cancelled` is a snapshot that no longer shows the run going, and
  // `refused` keeps the forge's own reason.
  type RunState = {
    phase: "confirm" | "cancelling" | "stalled" | "cancelled" | "refused";
    run: ActiveRun;
    message?: string;
  };
  let runStates = $state<Record<number, RunState>>({});
  // The list of runs to cancel is open under the toolbar.
  let pickerOpen = $state(false);
  let Picker = $state.raw<typeof CancelRunPicker | null>(null);
  let pickerProblem = $state("");
  // Bumped when a repository is locked, so the lock redraws.
  let lockTick = $state(0);
  // Bumped to draw the board's control again.
  let controlsTick = $state(0);
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  let lockTimer: ReturnType<typeof setTimeout> | undefined;
  // Whether any re-read since the cancel was accepted came back.
  let settleRead = false;
  const SETTLE_MS = 2500;
  const SETTLE_TRIES = 8;

  const cancelKey = (c: { forge: string; fullName: string }) =>
    `${c.forge}|${c.fullName}`;
  const cancelLock = $derived.by(() => {
    void lockTick;
    if (!target?.cancel) return "";
    const key = cancelKey(target.cancel);
    const lock = cancelLocks.get(key);
    if (!lock) return "";
    return Date.now() - lock.at > LOCK_MS ? "" : lock.message;
  });
  // The runs that can be cancelled, as the checks now name them. `allowed` is
  // the page's plain variable: a redraw of the controls reads it again.
  const runs = $derived.by(() => {
    void controlsTick;
    return target?.cancel && (target.cancel.allowed?.() ?? true)
      ? activeRuns(checks)
      : [];
  });
  // What the section draws: the runs still going, and any run the person has
  // acted on whose state still has something to say.
  const runEntries = $derived.by(() => {
    // A run the person has acted on keeps the name it had when they did: the
    // label depends on the other runs, and one finishing mustn't rename the
    // run a confirm step is asking about.
    const rows: { run: ActiveRun; state?: RunState }[] = runs.map((run) => {
      const state = runStates[run.runId];
      return {
        run: state
          ? { ...run, label: state.run.label, bare: state.run.bare }
          : run,
        state,
      };
    });
    for (const state of Object.values(runStates)) {
      if (!runs.some((r) => r.runId === state.run.runId))
        rows.push({ run: state.run, state });
    }
    return rows;
  });

  // The runs the button offers: not yet asked for, or still going after it was.
  const cancellableRuns = $derived(
    cancelLock
      ? []
      : runEntries.filter(
          ({ state }) =>
            !state || state.phase === "confirm" || state.phase === "stalled",
        ),
  );
  const cancellable = $derived(cancellableRuns.length);
  const pickerShown = $derived(pickerOpen && runEntries.length > 0);
  // With the token refused and the list shut, the reason stands where the
  // button was.
  const lockedText = $derived(
    cancelLock && !pickerShown && runs.length
      ? `Cancel run${runs.length === 1 ? "" : "s"} isn't available. ${cancelLock}`
      : "",
  );

  function focusIn(selector: string) {
    void tick().then(() =>
      dialog
        .querySelector<HTMLElement>(selector)
        ?.focus({ preventScroll: true }),
    );
  }

  // Only one run is asked about at a time.
  function dropQuestions() {
    for (const [id, state] of Object.entries(runStates)) {
      if (state.phase === "confirm") delete runStates[Number(id)];
    }
  }

  function startCancel(run: ActiveRun, focus: boolean) {
    dropQuestions();
    runStates[run.runId] = { phase: "confirm", run };
    if (focus) focusIn(`[data-cancel-confirm="${run.runId}"]`);
  }

  // With one run there is nothing to pick, so it opens on the question and
  // focus stays on the button that opened it.
  function togglePicker() {
    if (pickerShown) return closePicker();
    pickerOpen = true;
    void loadPicker();
    const [only, another] = cancellableRuns;
    if (only && !another) startCancel(only.run, false);
  }

  // Loaded on the press: most dialogs are only read.
  async function loadPicker() {
    const row = target;
    pickerProblem = "";
    try {
      Picker ??= (await import("./CancelRunPicker.svelte")).default;
    } catch {
      // Pressed in an earlier visit: nothing to say about this one.
      if (row !== target) return;
      pickerProblem = "Couldn't open the list. Reload the page.";
      pickerOpen = false;
      dropQuestions();
    }
  }

  function closePicker() {
    dropQuestions();
    pickerOpen = false;
    void tick().then(() =>
      (
        dialog.querySelector<HTMLElement>("[data-cancel-toggle]") ??
        dialog.querySelector<HTMLElement>(".pipeline-dialog-close")
      )?.focus({ preventScroll: true }),
    );
  }

  function keepRunning(run: ActiveRun) {
    if (runEntries.length === 1) return closePicker();
    delete runStates[run.runId];
    focusIn(`[data-cancel-run="${run.runId}"]`);
  }

  // Escape shuts the list first and the dialog second.
  function escaped(event: Event) {
    // The form hides the list, so Escape is the dialog's again.
    if (event.target !== dialog || !pickerShown || form) return;
    event.preventDefault();
    closePicker();
  }

  async function confirmCancel(run: ActiveRun) {
    const cancel = target?.cancel;
    if (!cancel) return;
    const row = target;
    runStates[run.runId] = { phase: "cancelling", run };
    try {
      const subject = subjectOf(row);
      await cancelRun(
        subject?.kind === "pull_request"
          ? { ...cancel, number: subject.number }
          : cancel,
        run.runId,
      );
    } catch (err) {
      const e = err as { code?: string; message?: string };
      const message = e.message || "The forge refused to cancel this run.";
      // That the token may not cancel is true of the repository whichever
      // dialog is open, so the lock is kept. What the person sees and hears is
      // for the dialog they asked in: a refusal that lands after it closed
      // must not turn up in the next one.
      if (cancelLocksRepo(e)) {
        cancelLocks.set(cancelKey(cancel), { message, at: Date.now() });
        lockTick++;
        // Redraw when the rest is over, in a dialog that is still open.
        if (row && target === row) armLockTimer(cancel);
      }
      if (!row || target !== row) return;
      runStates[run.runId] = { phase: "refused", run, message };
      speak(`Couldn't cancel ${runLabel(run)}. ${message}`);
      // A run that already finished is the commonest refusal: read again so
      // the list says so.
      void reread(row);
      return;
    }
    if (!row || target !== row) return;
    speak(`Cancelling ${runLabel(run)}.`);
    settleRead = false;
    settle(row, SETTLE_TRIES);
  }

  // Said aloud for every run given up on, and shown on each one's row.
  const gaveUp = (list: ActiveRun[]) =>
    settleRead
      ? `${runsPhrase(list)} still running. The forge hasn't stopped ${list.length === 1 ? "it" : "them"} yet.`
      : `Couldn't check whether ${runsPhrase(list, "or")} has stopped.`;

  // The forge takes a moment to stop a run, and the board's own snapshot may be
  // slower still, so read the checks again a few times until the run is gone.
  function settle(row: AnyTarget | null, left: number) {
    clearTimeout(settleTimer);
    if (!row || target !== row) return;
    if (!Object.values(runStates).some((s) => s.phase === "cancelling")) return;
    if (left <= 0) {
      // The forge took the cancel and no re-read showed the run stopped: give
      // the button back. It says the run is still going only if a re-read
      // actually saw that; otherwise it says it couldn't check.
      const runs: ActiveRun[] = [];
      for (const state of Object.values(runStates)) {
        if (state.phase !== "cancelling") continue;
        runs.push(state.run);
        runStates[state.run.runId] = {
          ...state,
          phase: "stalled",
          message: gaveUp([state.run]),
        };
      }
      speak(gaveUp(runs));
      return;
    }
    settleTimer = setTimeout(async () => {
      if (target !== row) return;
      if (await reread(row)) settleRead = true;
      settle(row, left - 1);
    }, SETTLE_MS);
  }

  // A run the person cancelled that the checks no longer show going has
  // stopped. A run they were asked to confirm that finished on its own has
  // nothing left to cancel, so its question goes.
  // Returns what to say, so a read that also changed jobs speaks it once.
  function reconcileRuns(list: Check[]): string {
    const stopped: string[] = [];
    const finished: string[] = [];
    for (const state of Object.values(runStates)) {
      // Missing from the active runs isn't enough: a failed run lookup leaves
      // the same jobs going with no run id. The run's own jobs must be seen
      // finished.
      if (!runStopped(state.run, list)) continue;
      if (state.phase === "cancelling" || state.phase === "stalled") {
        runStates[state.run.runId] = { ...state, phase: "cancelled" };
        stopped.push(runLabel(state.run));
      } else if (state.phase === "confirm") {
        delete runStates[state.run.runId];
        finished.push(runLabel(state.run));
      }
    }
    // With nothing left to list, the next run finds the list shut.
    if (!runEntries.length) pickerOpen = false;
    const lines: string[] = [];
    if (stopped.length) {
      lines.push(
        `${joinLabels(stopped, "and")} ${stopped.length === 1 ? "was" : "were"} cancelled.`,
      );
    }
    if (finished.length) {
      lines.push(
        `${joinLabels(finished, "and")} ${finished.length === 1 ? "has" : "have"} finished.`,
      );
    }
    return lines.join(" ");
  }

  // "ci is", "ci and release are", "This run is", "2 runs are". Unnamed runs
  // are counted, since "this run and this run" says nothing. With a word the
  // list is closed by it and no verb follows ("ci or release").
  function runsPhrase(runs: ActiveRun[], word?: string): string {
    const named = runs.filter((r) => r.runName).map((r) => r.runName);
    const unnamed = runs.length - named.length;
    const parts = [...named];
    if (unnamed) {
      parts.push(
        named.length
          ? `${unnamed} other ${unnamed === 1 ? "run" : "runs"}`
          : unnamed === 1
            ? "this run"
            : `${unnamed} runs`,
      );
    }
    let text = joinLabels(parts, word ?? "and");
    if (word) return text;
    if (!named.length && unnamed === 1)
      text = text.charAt(0).toUpperCase() + text.slice(1);
    return `${text} ${runs.length === 1 ? "is" : "are"}`;
  }

  // "ci", "ci and release", "ci, release and deploy".
  function joinLabels(labels: string[], word = "and"): string {
    if (labels.length < 2) return labels[0] ?? "";
    return `${labels.slice(0, -1).join(", ")} ${word} ${labels[labels.length - 1]}`;
  }

  // Stops the panel following the job a chip opened it at.
  let stopFollowing: () => void = () => {};

  function askForExcerpts(list: Check[]) {
    const picks = pickExcerptJobs(list, reads);
    if (!picks.length) return;
    const mine = excerptRun;
    void fillExcerpts(
      picks,
      (check, text) => {
        excerpts[excerptKey(check)] = text;
        speak(`Log excerpt loaded for ${check.name}.`);
      },
      fetch,
      () => mine !== excerptRun,
      undefined,
      reads,
    );
  }

  // One timer: redraw when the target's lock runs out. Moves rather than
  // stacks, and a lock left from an earlier dialog is picked up on open().
  function armLockTimer(cancel: { forge: string; fullName: string }) {
    clearTimeout(lockTimer);
    const lock = cancelLocks.get(cancelKey(cancel));
    if (!lock) return;
    const left = LOCK_MS - (Date.now() - lock.at);
    if (left < 0) return;
    lockTimer = setTimeout(() => lockTick++, left + 1);
  }

  export function open(next: AnyTarget) {
    // Already open: showModal() would throw, and the dialog is modal, so only
    // a stray second call gets here.
    if (dialog.open) return;
    target = next;
    offer.load({
      ...next.repo,
      ref: next.runRef ?? next.branch ?? "",
    });
    heading = {};
    staleNote = "";
    partial = false;
    excerptRun++;
    excerpts = { ...next.warm?.excerpts };
    reads = next.warm?.reads ?? newExcerptReads();
    runStates = {};
    pickerOpen = false;
    pickerProblem = "";
    showSkipped = tabStorage()?.getItem(SKIPPED_KEY) === "1";
    passedChoice = undefined;
    clearTimeout(settleTimer);
    clearTimeout(lockTimer);
    if (next.cancel) armLockTimer(next.cancel);
    speak.clear();
    pending = null;
    phase = "loading";
    checks = [];
    runFacts = [];
    unwatch?.();
    unwatch = null;
    dialog.showModal();
    // A row the page already watches has its list on the way. Any other opens
    // on the copy the server kept, if it has a good one, and then follows the
    // live list, which lands over it in place.
    const mine = excerptRun;
    const subject = subjectOf(next);
    const source = sourceOf(next);
    if (source) {
      unwatch = source.watch((event) => onFeed(next, event));
      return;
    }
    if (!subject) return;
    const follow = () => {
      if (mine !== excerptRun) return;
      unwatch = checkFeed.watch(subject, (event) => onFeed(next, event), {
        partial: true,
      });
    };
    if (checkFeed.watching(subject)) return follow();
    void readKeptChecks(subject).then((kept) => {
      if (mine !== excerptRun) return;
      if (kept?.length) void apply(next, { checks: kept });
      follow();
    });
  }

  // Live updates were turned back on: draw the list that came in meanwhile.
  export function resume() {
    const held = pending;
    const row = target;
    pending = null;
    if (!held || !row) return;
    staleNote = "";
    void apply(row, held);
  }

  // Draws the board's control again: what it reads outside the checks (the
  // forge's locks) changed.
  export function redrawControls() {
    controlsTick += 1;
  }

  // A list, or the reason there is none, arrived for the row.
  function onFeed(row: AnyTarget, event: SourceMessage) {
    if (target !== row) return;
    if (!asked && phase === "ready" && row.paused?.()) {
      // Drawing it would move the list under the person's hands.
      if ("error" in event) return;
      pending = event;
      staleNote = "Live updates are paused. These checks may be out of date.";
      return;
    }
    pending = null;
    void apply(row, event);
  }

  // Asks the server for the list again and resolves true when it came back,
  // whether or not anything changed.
  async function reread(row: AnyTarget): Promise<boolean> {
    asked = true;
    try {
      const source = sourceOf(row);
      if (source) return await source.refresh();
      const subject = subjectOf(row);
      return subject ? await checkFeed.refresh(subject) : false;
    } finally {
      asked = false;
    }
  }

  function retry(row: AnyTarget) {
    phase = "loading";
    void reread(row).then((ok) => {
      if (!ok && target === row && phase === "loading") {
        message = `${row.errorText}: no answer`;
        phase = "error";
      }
    });
  }

  // What the board's control reads off the runs: which run, and how it ended.
  // A start or end time moving alone changes nothing it draws.
  function outcomes(runs: readonly RunFacts[]): string {
    return JSON.stringify(
      runs.map(({ runId, runAttempt, status, conclusion }) => [
        runId,
        runAttempt,
        status,
        conclusion,
      ]),
    );
  }

  async function apply(row: AnyTarget, event: SourceMessage) {
    const again = phase === "ready";
    const wasPartial = partial;
    if ("error" in event) {
      if (again) {
        partial = false;
        staleNote = "Couldn't refresh these checks. They may be out of date.";
        return;
      }
      message = `${row.errorText}: ${event.error}`;
      phase = "error";
      return;
    }
    heading = event.heading ?? {};
    const next = event.checks;
    const nextRuns = event.runs ?? [];
    partial = event.partial === true;
    // The excerpts of a partial list wait for the complete one: its failed
    // checks may differ, and the read that completes it is on its way.
    const completed = wasPartial && !partial;
    if (!again) {
      runFacts = nextRuns;
      checks = next;
      const said = reconcileRuns(checks);
      staleNote = "";
      phase = "ready";
      if (partial)
        speak(
          `${said ? `${said} ` : ""}Showing the checks reported so far. Still loading the full list.`,
        );
      else if (said) speak(said);
      if (!partial) askForExcerpts(checks);
      if (row.job) void revealJob(row.job);
      return;
    }
    // Each check changes where it stands; nothing moves or redraws when no
    // check changed.
    const ordered = keepOrder(checks, next);
    staleNote = "";
    if (JSON.stringify(ordered) === JSON.stringify(checks)) {
      // A run can finish while its jobs read the same; the board's control
      // folds the runs too, so it is drawn again.
      if (outcomes(nextRuns) !== outcomes(runFacts)) {
        runFacts = nextRuns;
        controlsTick += 1;
      }
      if (completed) {
        speak("Full list loaded.");
        askForExcerpts(checks);
      }
      return;
    }
    runFacts = nextRuns;
    const line = announceChange(checks, ordered);
    const spot = focusSpot();
    // A row that changes group is drawn again, without the output it had open.
    forgetRows(movedKeys(checks, ordered));
    checks = ordered;
    const said = reconcileRuns(ordered);
    if (!partial) askForExcerpts(ordered);
    // One message per list: the announcer holds one at a time.
    const both = [said, line, completed ? "Full list loaded." : ""]
      .filter(Boolean)
      .join(" ");
    if (both) speak(both);
    if (spot) {
      await tick();
      restoreFocus(spot);
    }
  }

  // Brings the named job's row into view and gives it the focus, so a chip that
  // named the job leaves a keyboard or screen reader user on it. The row takes
  // focus only by script (tabindex -1), so it joins no tab order.
  async function revealJob(name: string) {
    await tick();
    const row = [...dialog.querySelectorAll<HTMLElement>("[data-check]")].find(
      (li) => li.querySelector(".pipeline-check-name")?.textContent === name,
    );
    if (!row) return;
    row.tabIndex = -1;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
    followJob(row);
  }

  // The panel keeps changing after the first list: log excerpts and other rows
  // grow above the job and push it down. Until the reader scrolls or moves the
  // focus, bring the job back into view as the content resizes.
  function followJob(row: HTMLElement) {
    stopFollowing();
    const body = row.closest<HTMLElement>(".pipeline-dialog-body");
    if (!body) return;
    const watch = new ResizeObserver(() => {
      if (document.activeElement !== row) return stopFollowing();
      row.scrollIntoView({ block: "nearest" });
    });
    const leave = ["wheel", "touchstart", "keydown", "pointerdown"];
    stopFollowing = () => {
      watch.disconnect();
      for (const type of leave) body.removeEventListener(type, stopFollowing);
      stopFollowing = () => {};
    };
    for (const el of body.children) watch.observe(el);
    for (const type of leave) body.addEventListener(type, stopFollowing);
  }

  // Each check's group, by the check's key.
  function groupsByKey(list: Check[]) {
    return new Map(
      checkKeys(list).map((key, i) => [key, checkGroupOf(list[i])]),
    );
  }

  function movedKeys(prev: Check[], next: Check[]): string[] {
    const now = groupsByKey(next);

    return [...groupsByKey(prev)]
      .filter(([key, group]) => now.get(key) !== group)
      .map(([key]) => key);
  }

  // Rows that stop being drawn take their output panel and copy flow with them.
  function forgetRows(keys: string[]) {
    for (const key of keys) {
      delete outputLoaded[key];
      delete excerptFlows[key];
    }
  }

  // Where the keyboard is in the list: the check's key and which of its row's
  // controls. A key of "" is a control outside the rows.
  function focusSpot() {
    const active = document.activeElement as HTMLElement | null;
    const body = dialog?.querySelector(".pipeline-dialog-body");
    if (!active || !body?.contains(active)) return null;
    const row = active.closest<HTMLElement>("[data-check]");
    const inRow = [...(row?.querySelectorAll(FOCUSABLE) ?? [])];

    return { key: row?.dataset.check ?? "", index: inRow.indexOf(active) };
  }

  // A check that changed group keeps the focus it had. One that folded away
  // hands it to the Passed button, and a control that is gone to the close
  // button, never to the page behind.
  function restoreFocus({ key, index }: { key: string; index: number }) {
    if (dialog.contains(document.activeElement)) return;
    const row = [...dialog.querySelectorAll<HTMLElement>("[data-check]")].find(
      (li) => li.dataset.check === key,
    );
    const inRow = row?.querySelectorAll<HTMLElement>(FOCUSABLE);
    const folded = !row && groupsByKey(checks).get(key) === "passed";
    const next =
      inRow?.[index] ??
      inRow?.[0] ??
      (folded
        ? dialog.querySelector<HTMLElement>(".pipeline-group-toggle")
        : null) ??
      dialog.querySelector<HTMLElement>(".pipeline-dialog-close");
    next?.focus({ preventScroll: true });
  }

  function keysIn(group: "passed" | "skipped"): string[] {
    return [...groupsByKey(checks)]
      .filter(([, id]) => id === group)
      .map(([key]) => key);
  }

  function togglePassed() {
    if (passedOpen) forgetRows(keysIn("passed"));
    passedChoice = !passedOpen;
  }

  function toggleSkipped() {
    if (showSkipped) forgetRows(keysIn("skipped"));
    showSkipped = !showSkipped;
    try {
      tabStorage()?.setItem(SKIPPED_KEY, showSkipped ? "1" : "0");
    } catch {
      // A full or blocked store only means the setting isn't remembered.
    }
  }

  // Fires for every way the dialog closes: Escape, the close button and a click
  // on the backdrop.
  function closed() {
    unwatch?.();
    unwatch = null;
    pending = null;
    excerptRun++;
    clearTimeout(settleTimer);
    clearTimeout(lockTimer);
    speak.clear();
    const done = target;
    target = null;
    offer.reset();
    done?.opener?.focus();
    done?.onClose?.();
  }

  // The backdrop is not a separate element: a click that lands on the dialog
  // itself, rather than on something inside it, is a click outside it.
  function outside(event: MouseEvent) {
    if (event.target === dialog) dialog.close();
  }

  // Copy log is for a failed or timed-out check that has something to copy:
  // an excerpt, or a job whose full log the board's checks url can name. Only
  // those two states carry an excerpt from the server, and a cancelled run is
  // not a failure to debug (Show output still opens its output).
  function excerptOf(check: Check): string {
    return check.excerpt ?? excerpts[excerptKey(check)] ?? "";
  }

  function copyableLog(check: Check): boolean {
    return canCopyLog(check, target?.repo);
  }

  // The forge's name for a board that doesn't name it.
  function forgeLabel(t: AnyTarget): string {
    const forge = t.repo.forge;

    return t.forgeName ?? forgeLabelOf(forge) ?? "the forge";
  }

  // Each check's key, so a redraw keeps a node, and the focus on it, with the
  // check it was drawn for when others come or go.
  const keyOf = $derived(
    new Map(checkKeys(checks).map((key, i) => [checks[i], key])),
  );
  const groups = $derived(groupChecks(checks));
  const skippedCount = $derived(
    groups.find((g) => g.id === "skipped")?.checks.length ?? 0,
  );
  const shownGroups = $derived(
    groups.filter((g) => showSkipped || g.id !== "skipped"),
  );
  // The run's own pill, as its row draws it from these checks, for the header.
  const headerPill = $derived(
    heading.pill ?? target?.pill?.(checks, runFacts) ?? null,
  );
  const passedOpen = $derived(passedChoice ?? !isUnfinished(checks));
  const shared = $derived(sharedNames(checks));
  // The board's own run address or the run the checks name (the failed one,
  // else the one still going, when there are several), so a pull request links
  // to a run as a branch does. None, no link.
  const runLink = $derived(
    footerRunLink(
      heading.runUrl ?? target?.runUrl,
      checks,
      target?.failureUrl?.(),
    ),
  );
  const runLinkLabel = $derived(
    target && runLink ? runLinkText(runLink.kind, forgeLabel(target)) : "",
  );
  const failed = $derived(
    checks.some((c) => {
      const state = checkState(c);

      return state === "failure" || state === "timed_out";
    }),
  );

  // The body scrolls when the list is long. It needs a tab stop of its own
  // unless a link or button inside it already is one (a dialog whose failures
  // all lack a run has neither). Its children come and go with the phase, so
  // the watch starts again when they do.
  function scrollStop(body: HTMLElement) {
    const start = () =>
      syncScrollRegion(body, {
        label: "Pipeline checks",
        skipIfFocusableDescendant: true,
      });
    let stop = start();
    const changes = new MutationObserver(() => {
      stop();
      stop = start();
    });
    changes.observe(body, { childList: true, subtree: true });
    return () => {
      changes.disconnect();
      stop();
    };
  }

  // The board's own control, drawn again with each change of the checks. A
  // control the keyboard was on keeps focus.
  function controls(host: HTMLElement) {
    void checks;
    void controlsTick;
    void runFacts;
    // Untracked: the control reads the page's snapshot (its lock, its row) and
    // redraws itself when that changes, so a snapshot update must not rebuild
    // it.
    // The target itself stays tracked, so pointing the dialog at another row
    // draws that row's control.
    const isFailed = failed;
    const shown = checks;
    const shownRuns = runFacts;
    const current = target;
    const node =
      untrack(() => current?.controls?.(isFailed, shown, shownRuns)) ?? null;
    // The button the keyboard was on, by its place among the control's buttons
    // (Rerun, then a failure's Copy), so it keeps focus when the control is drawn
    // again.
    const buttons = () =>
      Array.from(host.querySelectorAll<HTMLElement>("button"));
    const was = buttons().indexOf(document.activeElement as HTMLElement);
    // Focus the control itself held, when its button had gone (a lock).
    const onControl = was < 0 && host.contains(document.activeElement);
    host.replaceChildren(...(node ? [node] : []));
    if (node && was >= 0) {
      const now = buttons();
      (now[was] ?? now[0])?.focus({ preventScroll: true });
    } else if (node && onControl) {
      // A control with a button again gets the focus on it, not on its wrapper.
      const button = buttons()[0];
      if (button) button.focus({ preventScroll: true });
      else {
        node.tabIndex = -1;
        node.focus({ preventScroll: true });
      }
    }
  }
</script>

{#snippet list(items: Check[])}
  <ul class="pipeline-check-list">
    <!-- Keyed by name, and the nth of a shared name: two jobs can share a name
         with no page. -->
    {#each items as check (keyOf.get(check))}
      {const copyable = $derived(copyableLog(check))}
      {const forge = $derived(target ? forgeLabel(target) : "the forge")}
      {const control = $derived(checkControl(check, target?.repo))}
      {const hint = $derived(checkHint(check))}
      {const secs = $derived(checkDurationSeconds(check))}
      {const state = $derived(checkState(check))}
      {const word = $derived(checkUnknownWord(check))}
      {const withOutput = $derived(
        control === "output" && !!target && check.jobId != null,
      )}
      {const withView = $derived(withOutput || !!excerptOf(check))}
      <!-- The hint and the failed step come before the log they describe, in
           the page's order as well as the eye's. -->
      {#snippet contextRows()}
        {#if hint}
          <p class="pipeline-check-hint">{hint}</p>
        {/if}
        {#if check.failedStep}
          <p class="pipeline-check-step">Failed step: {check.failedStep}</p>
        {/if}
      {/snippet}
      <li class="pipeline-check" data-check={keyOf.get(check)}>
        <span
          class="pipeline-check-status {state}"
          title={word ? `Unknown: the forge reported "${word}"` : undefined}
        >
          {#each CHECK_GLYPHS[state] ?? [] as g (g.name)}
            <svg
              viewBox="0 0 16 16"
              class="check-glyph check-glyph-{g.name}"
              data-glyph={g.name}
              aria-hidden="true"
              focusable="false"
            >
              <!-- nosemgrep: svelte-at-html -- g.body comes only from the static CHECK_GLYPHS constant in #lib/ui/check-glyphs, never from forge data -->
              {@html g.body}
            </svg>
          {:else}
            <span class="dot"></span>
          {/each}
          {CHECK_STATE_LABELS[state] || state}
        </span>
        {#if word}
          <code class="pipeline-check-word" data-testid="check-forge-word">
            {word}
          </code>
        {/if}
        <span class="pipeline-check-name">{check.name}</span>
        {#if shared.has(check.name) && check.runName}
          <span class="pipeline-check-workflow">{check.runName}</span>
        {/if}
        {#if secs !== undefined}
          <span class="pipeline-check-duration">
            {formatCheckDuration(secs)}
          </span>
        {/if}
        {#if check.required === true}
          <span class="pipeline-check-required">Required</span>
        {/if}
        {#if isBlocking(check)}
          <span class="pipeline-check-flag">Blocking</span>
        {/if}
        {#if withOutput}
          <!-- The excerpt and the full output are one log view (#4652). -->
          <CheckRunOutput
            name={check.name}
            jobId={check.jobId}
            repo={target?.repo}
            run={check}
            runUrl={check.url}
            forgeName={forge}
            onloaded={(loaded) =>
              (outputLoaded[keyOf.get(check) ?? ""] = loaded)}
            earlier={excerptFlows[keyOf.get(check) ?? ""]}
            excerpt={excerptOf(check)}
            context={contextRows}
          />
        {:else if control === "open-on-forge" || control === "link"}
          <!-- Never an empty href, which would resolve to this page. A job with
               no log to read yet (queued, or running on GitHub) links to the
               forge's own page. -->
          {const linkText = $derived(checkLinkText(control, state, forge))}
          <!-- The same trailing slot and icon button as a row with output, so
               a row's actions sit in one place whatever its status (#3878). -->
          <div class="run-actions">
            <a
              class="run-icon-btn"
              href={check.url}
              target="_blank"
              rel="noopener"
              title={linkText}
              aria-label={checkLinkLabel(linkText, check.name)}
            >
              <ExternalLinkIcon />
            </a>
          </div>
        {/if}
        {#if excerptOf(check) && !withOutput}
          <!-- No output control, so the view shows the excerpt alone. -->
          <CheckRunOutput
            name={check.name}
            repo={target?.repo}
            runUrl={check.url}
            forgeName={forge}
            earlier={excerptFlows[keyOf.get(check) ?? ""]}
            excerpt={excerptOf(check)}
            context={contextRows}
          />
        {/if}
        {#if !withView}
          {@render contextRows()}
        {/if}
        <CopyCheckLog
          name={check.name}
          jobId={check.jobId}
          repo={target?.repo}
          excerpt={excerptOf(check)}
          forgeName={forge}
          {copyable}
          runKey={checkRunKey(check)}
          outputLoaded={outputLoaded[keyOf.get(check) ?? ""] ?? false}
          onflow={(flow) =>
            (excerptFlows = {
              ...excerptFlows,
              [keyOf.get(check) ?? ""]: flow,
            })}
        />
      </li>
    {/each}
  </ul>
{/snippet}

<dialog
  bind:this={dialog}
  id="pipeline-dialog"
  class="pipeline-dialog"
  aria-labelledby="pipeline-dialog-title"
  onclose={closed}
  oncancel={escaped}
  onclick={outside}
>
  <DialogHeader
    class="pipeline-dialog-header"
    align="start"
    title={form ? "Run a workflow" : "Pipeline checks"}
    titleId="pipeline-dialog-title"
    titleClass="pipeline-dialog-title"
    closeLabel={form ? "Close" : "Close pipeline checks"}
    closeClass="pipeline-dialog-close"
    onclose={() => dialog.close()}
  >
    <p class="pipeline-dialog-subtitle">
      {#if form && offer.repo}{offer.repo.fullName}{offer.repo.ref
          ? ` · ${offer.repo.ref}`
          : ""}{:else}{heading.subtitle ?? target?.subtitle ?? ""}{/if}
    </p>
    {#if !form && headerPill && phase === "ready"}
      <p class="pipeline-dialog-live">
        <CiPill model={headerPill} />
        {#if partial}
          <span class="pipeline-dialog-partial">
            Still loading the full list
          </span>
        {:else if !staleNote}
          <span
            class="live-note"
            title="This list updates as the checks change"
          >
            <span class="live-status">Live</span>
            <span class="live-updated">updating</span>
          </span>
        {/if}
      </p>
    {/if}
    {#if !form && target?.notice?.(headerPill)}
      <p class="pipeline-dialog-notice">{target.notice(headerPill)}</p>
    {/if}
  </DialogHeader>
  <p
    class="pipeline-paused-note"
    aria-live="polite"
    hidden={!staleNote || !!form}
  >
    {staleNote}
  </p>
  <p class="sr-only pipeline-live-status" aria-live="polite">{announcement}</p>
  <div class="pipeline-dialog-body" hidden={!!form} {@attach scrollStop}>
    {#if target && "control" in target && target.control && phase !== "loading"}
      {const control = $derived(target.control)}
      {const row = $derived(control.row())}
      {#if row}
        <div class="pipeline-source-control">
          <control.component
            {row}
            runId={heading.runId}
            onQueued={() => {
              control.onQueued();
              if (target) void reread(target);
            }}
          />
        </div>
      {/if}
    {/if}
    {#if phase === "loading"}
      <p class="pipeline-status">Loading checks…</p>
    {:else if phase === "error"}
      <div class="pipeline-error" role="alert">
        <p>{message}</p>
        {#snippet retryButton()}
          <button
            type="button"
            class="row-action"
            onclick={() => target && retry(target)}
          >
            Retry
          </button>
        {/snippet}
        <LoadFailureActions
          failure={{
            error: message,
            forge: target ? forgeLabel(target) : undefined,
            repository: target?.repo.fullName,
            branch: target?.branch,
            pullRequest: subjectOf(target)?.number,
          }}
          retry={retryButton}
        />
      </div>
    {:else if checks.length === 0}
      <p class="pipeline-status">
        {heading.emptyText ?? target?.emptyText ?? ""}
      </p>
    {:else}
      {#if target?.approve && ApproveRuns}
        <!-- Another row starts with no question and nothing said. -->
        {#key target}
          <ApproveRuns
            {checks}
            offer={target.approve}
            branch={target.branch}
            forge={forgeLabel(target)}
            {speak}
            reread={() => target && void reread(target)}
          />
        {/key}
      {/if}
      <div class="pipeline-controls" {@attach controls}></div>
      {#if skippedCount || cancellable || lockedText}
        <div class="pipeline-toolbar">
          {#if skippedCount}
            <button
              type="button"
              role="switch"
              aria-checked={showSkipped}
              class="pipeline-skip-switch"
              onclick={toggleSkipped}
            >
              <span class="pipeline-skip-track" aria-hidden="true"></span>
              Show skipped ({skippedCount})
            </button>
          {/if}
          {#if cancellable}
            <button
              type="button"
              class="row-action row-action-outlined pipeline-cancel-toggle"
              data-cancel-toggle
              aria-expanded={pickerShown}
              aria-controls={pickerShown && Picker
                ? "pipeline-cancel-picker"
                : undefined}
              onclick={togglePicker}
            >
              Cancel run{cancellable === 1 ? "" : `s (${cancellable})`}…
            </button>
          {/if}
          {#if lockedText}
            <p class="pipeline-rerun-status">{lockedText}</p>
          {/if}
          {#if pickerProblem}
            <p class="pipeline-rerun-status" role="alert">{pickerProblem}</p>
          {/if}
        </div>
      {/if}
      {#if Picker && runEntries.length}
        <Picker
          shut={!pickerShown}
          entries={runEntries}
          lock={pickerShown ? cancelLock : lockedText}
          onchoose={(run) => startCancel(run, true)}
          onkeep={keepRunning}
          onconfirm={confirmCancel}
          onclose={closePicker}
        />
      {/if}
      {#each shownGroups as group (group.id)}
        {const titleId = $derived(`pipeline-group-${group.id}`)}
        <div class="pipeline-group" role="group" aria-labelledby={titleId}>
          <h3 class="pipeline-group-title" id={titleId}>
            {#if group.id === "passed"}
              <button
                type="button"
                class="pipeline-group-toggle"
                aria-expanded={passedOpen}
                onclick={togglePassed}
              >
                <span aria-hidden="true">{passedOpen ? "▾" : "▸"}</span>
                {group.title} ({group.checks.length})
              </button>
            {:else}
              {group.title} ({group.checks.length})
            {/if}
          </h3>
          {#if group.id !== "passed" || passedOpen}
            {@render list(group.checks)}
          {/if}
        </div>
      {/each}
    {/if}
  </div>
  {#if target && (runLink || offer.workflows || offer.problem || offer.note)}
    <div class="pipeline-dialog-footer" hidden={!!form}>
      {#if offer.note}
        <p class="pipeline-run-note" id="pipeline-run-note">
          {offer.note}
          {#if offer.offBoard}
            <span>
              This board may not show it, because it runs on another branch or
              tag.
            </span>
          {/if}
        </p>
      {/if}
      {#if offer.problem}
        <div class="pipeline-run-problem">
          <p aria-live="polite">{offer.problem}</p>
          <button type="button" class="row-action" onclick={offer.retry}>
            Try again
          </button>
        </div>
      {/if}
      <div class="pipeline-run-actions">
        {#if runLink}
          <a
            class="pipeline-run-button"
            href={runLink.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="{runLinkLabel} (opens in a new tab)"
          >
            {#if runLink.kind !== "failed-check"}<ForgeMark
                forge={target.repo.forge}
              />{/if}{runLinkLabel}<ExternalLinkIcon />
          </a>
        {/if}
        {#if offer.workflows}
          <button
            type="button"
            class="pipeline-run-start"
            aria-describedby={offer.note ? "pipeline-run-note" : undefined}
            bind:this={offer.button}
            onclick={offer.show}
          >
            Run a workflow
          </button>
        {/if}
      </div>
    </div>
  {/if}
  {#if form && offer.repo && offer.workflows && target}
    {const Form = $derived(form)}
    {const name = $derived(forgeLabel(target))}
    <Form
      forge={offer.repo.forge}
      fullName={offer.repo.fullName}
      forgeName={name}
      startRef={offer.repo.ref}
      initial={offer.workflows}
      chosen={target.runWorkflow}
      oncancel={offer.cancel}
      onstarted={offer.reporter(name)}
    />
  {/if}
</dialog>

<style>
  /* The slot the board's own control is drawn into adds no box of its own. */
  .pipeline-controls {
    display: contents;
  }
  .pipeline-source-control {
    display: flex;
    flex-direction: column;
    align-items: start;
    gap: 8px;
    margin-bottom: 16px;
  }
  .pipeline-source-control:not(:has(button, p:not(.sr-only))) {
    display: contents;
  }
  .pipeline-run-note,
  .pipeline-run-problem p {
    margin: 0 0 8px;
    font-size: 0.78125rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .pipeline-run-problem {
    margin-bottom: 8px;
  }
  .pipeline-run-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }
  .pipeline-run-actions > a {
    flex: 1 1 auto;
    width: auto;
    justify-content: center;
  }
  .pipeline-run-start {
    flex: 1 1 auto;
    min-height: var(--tap);
    padding: 8px 14px;
    border: 1px solid var(--control-border);
    border-radius: 8px;
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
  }
  .pipeline-run-start:hover {
    background: var(--surface-sunken);
  }
  .pipeline-run-start:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @media (width > 760px) {
    .pipeline-run-actions > a,
    .pipeline-run-start {
      flex: 0 0 auto;
    }
  }
  .pipeline-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  .pipeline-toolbar p {
    margin: 0;
  }
  .pipeline-cancel-toggle {
    min-height: 44px;
    margin-left: auto;
  }
  .pipeline-skip-switch,
  .pipeline-group-toggle {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 4px;
    border: 0;
    border-radius: var(--radius);
    background: none;
    font: inherit;
    cursor: pointer;
  }
  .pipeline-skip-switch {
    font-size: 0.8125rem;
    color: var(--ink);
  }
  .pipeline-skip-track {
    display: inline-flex;
    width: 32px;
    height: 18px;
    padding: 2px;
    border: 1px solid var(--ink-3);
    border-radius: 999px;
  }
  .pipeline-skip-track::after {
    content: "";
    width: 12px;
    border-radius: 999px;
    background: var(--ink-3);
  }
  [aria-checked="true"] > .pipeline-skip-track {
    justify-content: flex-end;
    border-color: var(--accent);
  }
  [aria-checked="true"] > .pipeline-skip-track::after {
    background: var(--accent);
  }
  /* Forced colours paints the thumb's own fill as the background, which
     loses it; a system colour survives. */
  @media (forced-colors: active) {
    .pipeline-skip-track::after {
      background: CanvasText;
    }
    [aria-checked="true"] > .pipeline-skip-track::after {
      background: Highlight;
    }
  }
  .pipeline-group-toggle {
    color: inherit;
    text-transform: inherit;
    letter-spacing: inherit;
  }
  .pipeline-check-required {
    flex: none;
    padding: 2px 8px;
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    font-size: 0.6875rem;
    color: var(--ink-3);
  }
  .pipeline-check-workflow {
    font-size: 0.75rem;
    color: var(--ink-3);
    overflow-wrap: anywhere;
  }
</style>
