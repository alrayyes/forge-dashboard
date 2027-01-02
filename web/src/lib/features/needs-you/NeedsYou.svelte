<!--
@component
What needs the person now, one line each, on the Needs you page. Lines can
be hidden and brought back (#8463). It draws nothing where there is nothing to
say.
-->
<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { httpHref } from "#lib/main-branches.js";
  import { CopyFlow } from "#lib/copy-flow.svelte.js";
  import { forgeLabelOf } from "#lib/data/forges.js";
  import { repoUrlOf } from "#lib/ui/repo-url.js";
  import type { HeldRun } from "#lib/approve-run.js";
  import type { Schema } from "#lib/data/api.js";
  import type { PullRequestItem } from "#lib/data/wire.js";
  import { branchRowModel, type MainBranch } from "#lib/main-branches.js";
  import { pullCiPill } from "#lib/pull-ci-pill.js";
  import ActionsMenu from "#lib/ui/ActionsMenu.svelte";
  import CiPill from "#lib/ui/CiPill.svelte";
  import CiTally from "#lib/ui/CiTally.svelte";
  import ApprovalAsk from "#lib/ApprovalAsk.svelte";
  import {
    Approved,
    ApprovalFlow,
    sendApprovals,
  } from "#lib/data/approving.svelte.js";
  import {
    type Approval,
    approvalTitle,
    deploymentLines,
    approveLabel,
    approvedSentence,
    heldRunsOf,
    runNames,
    waitingSince,
  } from "#lib/data/approvals.js";
  import FilterToggle from "#lib/ui/FilterToggle.svelte";
  import { missingSentence, type MissingList } from "./missing.js";
  import type { Component, ComponentProps } from "svelte";
  import type { ActionsMenuItem } from "#lib/ui/actions-menu-types.js";
  import {
    backIn,
    type HideItem,
    type HideKind,
    type Hiding,
    hiddenSentence,
    inDays,
    isSettled,
    KIND_PLURALS,
    type Override,
    resolveHiding,
  } from "./hiding.js";
  import type { AccessChange } from "./access-changes.js";
  import { lineRefOf } from "./line-ref.js";
  import { type ExpiringAccessToken, expiryWords } from "./access-tokens.js";
  import { type SecretAlert, SECRET_WORKS } from "#lib/data/secret-alerts.js";
  import type { ForgeNotification } from "#lib/data/forge-notifications.js";
  import type { OfflineRunner } from "./offline-runners.js";
  import type { PushMirror, PushMirrorSyncResult } from "./push-mirrors.js";
  import type { VulnerabilityReport } from "#lib/data/vulnerability-reports.js";
  import type { FailedDeployment } from "#lib/main-branches-deployed.js";
  import type {
    FailedScheduledRun,
    InactiveSchedule,
    MissedRun,
  } from "./main-branches-scheduled.js";
  import { passedByHand } from "#lib/hand-run-pass.js";
  import { acceptedText } from "#lib/run-workflow.js";
  import {
    handRunRefusal,
    isHandRunSending,
    isHandRunStarted,
    markHandRunAnswered,
    markHandRunSending,
    markHandRunStarted,
  } from "#lib/scheduled-hand-run.svelte.js";
  import {
    rerunScheduledRun,
    scheduledRerunOffer,
    runSignature,
    scheduledRerunView,
  } from "#lib/scheduled-rerun.svelte.js";
  import { createMissedRunOffers } from "./missed-run-offers.svelte.js";
  import type { ScheduleLine, ScheduleLines } from "./schedule-line-types.js";
  import type { CopyOutcome } from "#lib/run-log.js";
  import {
    effectiveZone,
    elapsedShort,
    formatTime,
    formatterFor,
    tickingNow,
  } from "#lib/time.svelte.js";

  type PullRequest = Schema<"PullRequest">;

  // `ago` words an age the way the rows below do. Leaked secrets come first,
  // then vulnerability reports, offline runners, failed deployments, failed
  // scheduled runs, missed ones, schedules GitHub turned off, access changes, failing push mirrors, the runs
  // waiting for approval, the forge
  // notifications that need the account and, last, the access tokens about to
  // expire, each as the server ordered them. `onhide`
  // and `onrestore` say whether the server kept the answer. `onSync` asks for a repository's mirrors to sync and resolves with
  // how it came out.
  let {
    typeBar: TypeBar,
    unread = [],
    onretry = () => {},
    alerts,
    reports = [],
    runners = [],
    deployments = [],
    scheduled = [],
    missed = [],
    inactive = [],
    schedules,
    waitingRuns = () => 0,
    access = [],
    mirrors = [],
    notifications = [],
    accessTokens = [],
    pulls = [],
    branches = [],
    onchecks,
    asked = null,
    onasked = () => {},
    ago,
    onSync = async () => ({ result: "failed" }),
    onhide = async () => true,
    onrestore = async () => true,
  }: {
    // Draws the type filter. The page passes it in: it belongs to filters.
    typeBar?: Component<{
      label: string;
      name: string;
      groupId: string;
      options: { value: string; label: string; n: number }[];
      picked: string;
      results: number;
      onpick: (value: string) => void;
    }>;
    // The lists the server couldn't read, and what asks for them again.
    unread?: MissingList[];
    onretry?: () => void;
    alerts: SecretAlert[];
    reports?: VulnerabilityReport[];
    runners?: OfflineRunner[];
    deployments?: FailedDeployment[];
    scheduled?: FailedScheduledRun[];
    missed?: MissedRun[];
    inactive?: InactiveSchedule[];
    // The Scheduled runs row of a schedule line's workflow.
    schedules?: ScheduleLines;
    // How many runs wait for a runner that has nothing else online.
    waitingRuns?: (runner: OfflineRunner) => number;
    access?: AccessChange[];
    mirrors?: PushMirror[];
    notifications?: ForgeNotification[];
    accessTokens?: ExpiringAccessToken[];
    // The pull requests and default branches of the board: what waits for
    // approval on them is a line, and a line about one of them shows its CI.
    pulls?: PullRequest[];
    branches?: MainBranch[];
    // Opens the checks panel.
    onchecks?: (
      of: { pull: PullRequest } | { branch: MainBranch },
      opener?: HTMLElement,
    ) => void;
    // The item a tapped notification asked for. Its line is shown and focused
    // once it is listed, and `onasked` says so.
    asked?:
      | { forge: string; fullName: string; number: number }
      | { line: string }
      | { accessId: string }
      | null;
    onasked?: () => void;
    ago: (iso: string) => string;
    onSync?: (fullName: string) => Promise<PushMirrorSyncResult>;
    onhide?: (items: HideItem[], days?: number) => Promise<boolean>;
    onrestore?: (items: HideItem[]) => Promise<boolean>;
  } = $props();

  // One copy flow per failed scheduled run's line. What it copied or shows
  // belongs to one run: a later run of the workflow starts it over.
  const copies = new Map<string, { flow: CopyFlow; run: string }>();
  const runId = (run: FailedScheduledRun) => `${run.url}|${run.at}`;
  function copyOf(key: string, run: FailedScheduledRun): CopyFlow {
    let held = copies.get(key);
    if (!held) {
      const forge = () => forgeLabelOf(run.forge);
      held = { flow: new CopyFlow(forge, "details"), run: runId(run) };
      copies.set(key, held);
    }
    return held.flow;
  }
  $effect.pre(() => {
    const listed = new Map(
      scheduled.map((run) => [
        `scheduled:${run.forge}:${run.fullName}/${run.workflow}`,
        runId(run),
      ]),
    );
    untrack(() => {
      for (const [key, held] of copies) {
        const now = listed.get(key);
        if (now === held.run) continue;
        held.flow.reset();
        if (now === undefined) copies.delete(key);
        else held.run = now;
      }
    });
  });
  onDestroy(() => {
    for (const { flow } of copies.values()) flow.destroy();
  });
  const scheduledRunName = (run: FailedScheduledRun) =>
    `scheduled run of ${run.name} in ${run.fullName}`;

  const offers = createMissedRunOffers();
  $effect(() => {
    const listed = missed;
    untrack(() => offers.ask(listed));
  });

  const sameDay = (iso: string, now: number) => {
    const date = formatterFor("en-CA", effectiveZone(), {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return date.format(new Date(iso)) === date.format(now);
  };
  // What was due and never started, when one last did, and why that may be.
  function missedWords(run: MissedRun) {
    const { forge, state, firstDueAt, dueCount, lastRunAt } = run;
    const now = tickingNow();
    const today = sameDay(firstDueAt, now) ? "today " : "";
    const when = `${today}at ${formatTime(firstDueAt, effectiveZone(), now)}`;
    // The server counts to 1000, which then means that or more.
    const count = dueCount >= 1000 ? `${dueCount} or more` : `${dueCount}`;
    const due =
      dueCount > 1
        ? `${count} runs were due, the first ${when}.`
        : `It was due ${when}.`;
    const last = lastRunAt
      ? `The last scheduled run was ${ago(lastRunAt)}.`
      : "It has never had a scheduled run.";
    // With no state from the forge, turned off can't be ruled out.
    const off =
      state === "unknown"
        ? ` It may be turned off in ${forgeLabelOf(forge)}.`
        : "";
    return `${due} ${last}${off}`;
  }

  // The Scheduled runs row behind a line about a schedule, once it is read.
  function scheduleOf(line: Line): ScheduleLine | undefined {
    if (line.kind === "scheduled" || line.kind === "missed")
      return schedules?.of(line.run);
    if (line.kind === "inactive") return schedules?.of(line.schedule);
    return undefined;
  }
  // The pill's dialog links the run, so a second link to it says nothing.
  const inPill = (
    schedule: ScheduleLine | undefined,
    url: string | null | undefined,
  ) => !!schedule?.checks && httpHref(url ?? "") === schedule.runHref;

  // The row whose "Run a workflow" drawer is open.
  type HandRun = Parameters<typeof markHandRunSending>[0];
  let running = $state.raw<{
    row: ComponentProps<RunDialogComponent>["row"] & HandRun;
    ref: string;
  } | null>(null);
  type RunDialogComponent =
    typeof import("#lib/RunScheduledDialog.svelte").default;
  // The drawer and its form are loaded when one is first asked for.
  let RunDialog = $state.raw<RunDialogComponent>();
  async function openRun(row: NonNullable<typeof running>["row"], ref: string) {
    RunDialog ??= (await import("#lib/RunScheduledDialog.svelte")).default;
    running = { row, ref };
  }
  const branchOf = (of: { forge: string; fullName: string }) =>
    branches.find((b) => b.forge === of.forge && b.fullName === of.fullName)
      ?.branch ?? "";
  function send(run: HandRun, workflowName: string, ref: string) {
    markHandRunSending(run);
    return (error: string | undefined, drawerOpen: boolean) => {
      // An open drawer says a refusal itself.
      markHandRunAnswered(run, drawerOpen ? undefined : error);
      if (error) return;
      markHandRunStarted(run);
      spoken = acceptedText(forgeLabelOf(run.forge), workflowName, ref);
      schedules?.reread();
    };
  }

  const rerunView = (run: FailedScheduledRun) =>
    scheduledRerunView(run, runSignature(run.url, run.at), tickingNow());

  const rerun = (run: FailedScheduledRun) =>
    rerunScheduledRun(run, runSignature(run.url, run.at), schedules?.reread);

  // What a rerun has to say on the line: why it can't be asked, or how it went.
  function rerunWords(run: FailedScheduledRun): string {
    if (run.rerun && !run.rerun.available) return run.rerun.reason ?? "";
    const { failure, queued } = rerunView(run);
    if (queued) return "Rerun queued.";
    if (!failure) return "";
    const lead = failure.passes
      ? "Couldn’t rerun the failed checks."
      : `${forgeLabelOf(run.forge)} refused the rerun.`;
    return `${lead} ${failure.message}`;
  }
  // The words and the reads behind the button load on its first press.
  function copyDetails(flow: CopyFlow, run: FailedScheduledRun) {
    const forgeName = forgeLabelOf(run.forge);
    let words = (_: CopyOutcome, __: boolean) => "";
    void flow.copy(
      async (guard) => {
        const copying = await import("./scheduled-copy.js");
        const details = await copying.scheduledDetails(run, forgeName);
        guard();
        words = (outcome, keyboard) =>
          copying.scheduledCopyStatus(outcome, details, forgeName, keyboard);
        return details.prepared;
      },
      (outcome, _, keyboard) => words(outcome, keyboard),
    );
  }

  const KIND_WORDS = {
    public: "the visibility settings of",
    deployKey: "the deploy key page of",
    collaborator: "the collaborators page of",
  };
  const what = (c: AccessChange) =>
    c.kind === "deployKey"
      ? `new deploy key on ${c.fullName}`
      : c.kind === "public"
        ? `${c.fullName} going public`
        : `${c.subject} joining ${c.fullName}`;

  type Waiting = {
    kind: "approval";
    key: string;
    approval: Approval;
    of: { pull: PullRequest } | { branch: MainBranch };
    runs: HeldRun[];
    forge: string;
    fullName: string;
    number?: number;
    where: string;
    url: string;
  };
  const approved = new Approved();
  const sinceOf = (approval: Approval, run: HeldRun) =>
    approval.runs.find((r) => r.runId === run.runId)?.since;
  const waitingLines = $derived<Waiting[]>([
    ...pulls.flatMap((pull) =>
      pull.approval
        ? [
            {
              kind: "approval" as const,
              key: `approval:${pull.forge}:${pull.repo}#${pull.number}`,
              approval: pull.approval,
              of: { pull },
              runs: heldRunsOf(pull.approval),
              forge: pull.forge,
              fullName: pull.repo,
              number: pull.number,
              where: `${pull.repo}#${pull.number}`,
              url: pull.url,
            },
          ]
        : [],
    ),
    ...branches.flatMap((branch) =>
      branch.approval
        ? [
            {
              kind: "approval" as const,
              key: `approval:${branch.forge}:${branch.fullName}@${branch.branch}`,
              approval: branch.approval,
              of: { branch },
              runs: heldRunsOf(branch.approval),
              forge: branch.forge,
              fullName: branch.fullName,
              where: `${branch.branch} of ${branch.fullName}`,
              url: branch.approval.runs[0]?.url ?? branch.url,
            },
          ]
        : [],
    ),
    ...deploymentLines(branches).map(({ branch, approval, key, where }) => ({
      kind: "approval" as const,
      key,
      approval,
      of: { branch },
      runs: heldRunsOf(approval),
      forge: branch.forge,
      fullName: branch.fullName,
      where,
      url: approval.runs[0]?.url ?? branch.url,
    })),
  ]);
  const unapproved = $derived(
    waitingLines.flatMap((line) => {
      const runs = line.runs.filter(
        (run) => !approved.has(line.key, run, sinceOf(line.approval, run)),
      );
      return runs.length ? [{ ...line, runs }] : [];
    }),
  );

  // Each line's question and answer, kept while it is listed.
  const flows = new Map<string, ApprovalFlow>();
  function flowOf({ key, where }: Waiting): ApprovalFlow {
    let flow = flows.get(key);
    if (!flow) {
      flow = new ApprovalFlow(where);
      flows.set(key, flow);
    }
    return flow;
  }
  // Read out, and not drawn: the line it is about draws the same words.
  let spoken = $state("");
  let list = $state<HTMLElement>();

  // A question taken back leaves the focus on what was pressed to answer it.
  async function withdraw(key: string, flow: ApprovalFlow) {
    spoken = flow.withdrawn;
    const next = flow.question ? ".needs-you-yes" : ".needs-you-withdrawn";
    await tick();
    const row = list?.querySelector(`[data-approval="${CSS.escape(key)}"]`);
    await focusIn(row ?? null, next);
  }

  // A line that has gone can't show what became of it, so the card does.
  async function sayLost(text: string) {
    told = { text };
    await tick();
    if (document.activeElement === document.body) heading?.focus();
  }
  $effect.pre(() => {
    const lines = waitingLines;
    untrack(() => {
      approved.keep(
        lines.flatMap((line) =>
          line.runs.map((run): [string, HeldRun, string | undefined] => [
            line.key,
            run,
            sinceOf(line.approval, run),
          ]),
        ),
      );
      const lost: string[] = [];
      for (const [key, flow] of flows) {
        const now = lines.find((line) => line.key === key);
        if (now) {
          if (flow.sync(now.runs)) void withdraw(key, flow);
          continue;
        }
        flows.delete(key);
        const words = flow.lastWords();
        if (words) lost.push(words);
      }
      if (lost.length) void sayLost(lost.join(" "));
    });
  });

  async function focusIn(row: Element | null, selector: string) {
    await tick();
    row?.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }
  function askApproval(line: Waiting, event: MouseEvent) {
    const opener = event.currentTarget as HTMLElement;
    if (approveLabel(line.runs) === "Review approvals") {
      onchecks?.(line.of, opener);
      return;
    }
    spoken = "";
    flowOf(line).ask(line.runs);
    void focusIn(opener.closest("li"), ".needs-you-yes");
  }
  function cancelApproval(line: Waiting, event: MouseEvent) {
    const row = (event.currentTarget as HTMLElement).closest("li");
    flowOf(line).cancel();
    void focusIn(row, ".needs-you-approve");
  }
  async function approve(line: Waiting, event: MouseEvent) {
    const row = (event.currentTarget as HTMLElement).closest("li");
    const flow = flowOf(line);
    const runs = flow.take();
    if (!runs.length) return;
    const target = {
      forge: line.forge as HideItem["forge"],
      fullName: line.fullName,
      number: line.number,
    };
    const sent = await sendApprovals(target, runs, line.where);
    flow.settle(sent.failure);
    for (const run of sent.approved)
      approved.add(line.key, run, sinceOf(line.approval, run));
    if (sent.failure) {
      if (flows.get(line.key) === flow) {
        void focusIn(row, ".needs-you-approve");
      } else void sayLost(sent.failure);
      return;
    }
    told = {
      text: approvedSentence(
        sent.approved.map((r) => r.label),
        line.where,
        forgeLabelOf(line.forge),
      ),
    };
    await tick();
    heading?.focus();
  }

  const pullKey = (forge: string, repo: string, number: number) =>
    `${forge}:${repo}#${number}`;
  const pullsByKey = $derived(
    new Map(pulls.map((p) => [pullKey(p.forge, p.repo, p.number), p])),
  );
  const repoKey = (forge: string, fullName: string) => `${forge}:${fullName}`;
  const branchesByRepo = $derived(
    new Map(branches.map((b) => [repoKey(b.forge, b.fullName), b])),
  );
  // What a line's CI is read from: the pull request it is about, or the default
  // branch. A line about neither has no CI.
  function subjectOf(
    line: Line,
  ): { pull: PullRequest } | { branch: MainBranch } | undefined {
    const onBranch = (of: { forge: string; fullName: string }) => {
      const branch = branchesByRepo.get(repoKey(of.forge, of.fullName));
      return branch && { branch };
    };
    switch (line.kind) {
      case "approval":
        return line.of;
      case "notification": {
        const n = line.notification;
        if (!n.isPullRequest) return undefined;
        const pull = pullsByKey.get(pullKey(n.forge, n.fullName, n.number));
        return pull && { pull };
      }
      case "deployment":
        return onBranch(line.deployment);
      case "scheduled":
      case "missed":
        return onBranch(line.run);
      case "inactive":
        return onBranch(line.schedule);
      default:
        return undefined;
    }
  }
  // On a branch line the pill is the branch's state, not the outcome the line
  // reports, so its hidden words say which.
  function branchPill(
    of: { branch: MainBranch },
    model: NonNullable<ReturnType<typeof branchRowModel>>,
  ) {
    const { branch } = of.branch;
    const hidden = [
      model.hidden.replace(/\.$/, ""),
      `CI status of the ${branch} branch`,
    ]
      .filter(Boolean)
      .join(". ");
    return { of, branch, model: { ...model, hidden } };
  }
  // The pill the subject's own row draws, where its checks are known.
  function ciOf(line: Line) {
    const of = subjectOf(line);
    if (!of) return undefined;
    if ("branch" in of) {
      const model = branchRowModel(of.branch);
      return model ? branchPill(of, model) : undefined;
    }
    // The board sends the wire's pull requests; the pill reads the same rows.
    const { status, model } = pullCiPill(of.pull as PullRequestItem);
    if (status === "none" || status === "unknown") return undefined;
    return { of, branch: undefined, model };
  }

  type Line =
    | Waiting
    | { kind: "secret"; key: string; alert: SecretAlert }
    | { kind: "report"; key: string; report: VulnerabilityReport }
    | { kind: "runner"; key: string; runner: OfflineRunner }
    | { kind: "deployment"; key: string; deployment: FailedDeployment }
    | { kind: "scheduled"; key: string; run: FailedScheduledRun }
    | { kind: "missed"; key: string; run: MissedRun }
    | { kind: "inactive"; key: string; schedule: InactiveSchedule }
    | { kind: "access"; key: string; change: AccessChange }
    | { kind: "mirror"; key: string; mirror: PushMirror }
    | { kind: "notification"; key: string; notification: ForgeNotification }
    | { kind: "token"; key: string; token: ExpiringAccessToken };
  const lines = $derived<Line[]>([
    ...alerts.map((alert) => ({
      kind: "secret" as const,
      key: `secret:${alert.fullName}#${alert.number}`,
      alert,
    })),
    ...reports.map((report) => ({
      kind: "report" as const,
      key: `report:${report.fullName}#${report.id}`,
      report,
    })),
    ...runners.map((runner) => ({
      kind: "runner" as const,
      key: `runner:${runner.fullName}/${runner.name}`,
      runner,
    })),
    ...deployments.map((deployment) => ({
      kind: "deployment" as const,
      key: `deployment:${deployment.forge}:${deployment.fullName}/${deployment.environment}`,
      deployment,
    })),
    ...scheduled.map((run) => ({
      kind: "scheduled" as const,
      key: `scheduled:${run.forge}:${run.fullName}/${run.workflow}`,
      run,
    })),
    ...missed.map((run) => ({
      kind: "missed" as const,
      key: `missed:${run.forge}:${run.fullName}/${run.workflow}`,
      run,
    })),
    ...inactive.map((schedule) => ({
      kind: "inactive" as const,
      key: `inactive:${schedule.forge}:${schedule.fullName}/${schedule.workflow}`,
      schedule,
    })),
    ...access.map((change) => ({
      kind: "access" as const,
      key: `access:${change.id}`,
      change,
    })),
    ...mirrorLines(mirrors),
    ...unapproved,
    ...notifications.map((notification) => ({
      kind: "notification" as const,
      key: `notification:${notification.forge}:${notification.fullName}#${notification.number}:${notification.kind}`,
      notification,
    })),
    ...accessTokens.map((token) => ({
      kind: "token" as const,
      key: `token:${token.organization}/${token.hideId}:${token.owner}/${token.name}`,
      token,
    })),
  ]);
  const day = (iso: string) =>
    formatterFor("en-GB", effectiveZone(), {
      day: "numeric",
      month: "short",
    }).format(new Date(iso));
  const itemRef = (n: ForgeNotification) => `${n.fullName}#${n.number}`;
  const lineRef = (n: { forge: string; fullName: string; number: number }) =>
    `${n.forge}:${n.fullName}#${n.number}`;
  const NOTIFIED: Record<ForgeNotification["kind"], string> = {
    mention: "You were mentioned in",
    assigned: "You’re assigned to",
    reviewRequest: "Your review is requested on",
  };
  // Two failing mirrors of one repository can push to the same host and fail
  // at the same moment, and the server gives them no name, so the count of
  // lines already seen for that repository and host keeps each key its own.
  function mirrorLines(list: PushMirror[]) {
    const seen: Record<string, number> = {};
    return list.map((mirror) => {
      const base = `mirror:${mirror.fullName}@${mirror.host}`;
      seen[base] = (seen[base] ?? 0) + 1;
      return { kind: "mirror" as const, key: `${base}#${seen[base]}`, mirror };
    });
  }

  // What each repository's last requested sync came to. A repository whose
  // mirrors work again leaves the card at once and is told of in a note.
  let syncing = $state<string[]>([]);
  let outcomes = $state<Record<string, PushMirrorSyncResult>>({});
  // A repository told to work again is hidden by when its mirrors were first
  // seen failing, so one that fails again is a new failure and shows.
  let healed = $state<{ fullName: string; host: string; since: string[] }[]>(
    [],
  );
  async function sync(mirror: PushMirror) {
    const name = mirror.fullName;
    syncing = [...syncing, name];
    const result = await onSync(name);
    syncing = syncing.filter((n) => n !== name);
    if (result.result === "worksAgain") {
      const since = mirrors
        .filter((m) => m.fullName === name)
        .map((m) => m.failingSince);
      healed = [...healed, { fullName: name, host: mirror.host, since }];
      delete outcomes[name];
    } else {
      outcomes[name] = result;
    }
  }
  const visible = $derived(
    lines.filter(
      (line) =>
        line.kind !== "mirror" ||
        !healed.some(
          (note) =>
            note.fullName === line.mirror.fullName &&
            note.since.includes(line.mirror.failingSince),
        ),
    ),
  );
  // The note goes once the repository fails again.
  const notes = $derived(
    healed.filter(
      (note) =>
        !mirrors.some(
          (m) =>
            m.fullName === note.fullName &&
            !note.since.includes(m.failingSince),
        ),
    ),
  );
  const forTheHost = (host: string) => (host ? ` to ${host}` : "");
  const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
  const failingFor = (iso: string) => {
    const held = elapsedShort(iso);
    return held === "just now"
      ? "Failing since just now."
      : `Failing for ${held}.`;
  };
  const SAYS = (outcome: PushMirrorSyncResult | undefined) => {
    switch (outcome?.result) {
      case "stillFailing":
        return `Tried just now, failed again: ${lower(outcome.error ?? "The last sync failed.")}`;
      case "pending":
        return "Sync requested. It hasn't finished yet.";
      case "notAllowed":
        return "Syncing wasn't allowed. The token needs write access to the repository.";
      case "failed":
        return "Couldn't ask for a sync. Try again.";
      default:
        return "";
    }
  };
  // How long it has been, never a date; "just now" stands alone.
  const seen = (iso: string) => {
    const held = elapsedShort(iso);
    return held === "just now"
      ? "Seen offline just now."
      : `Seen offline for ${held}.`;
  };
  const word = (severity: string) =>
    severity.charAt(0).toUpperCase() + severity.slice(1);

  // What a line is hidden by, and what the card calls it when it says so.
  function hidingOf(
    line: Line,
  ): [HideKind, Hiding & { forge: string; fullName: string }, string] {
    switch (line.kind) {
      case "approval":
        return [
          "approval",
          {
            ...line.approval,
            forge: line.forge,
            fullName: line.fullName,
          },
          `waiting approval on ${line.where}`,
        ];
      case "secret":
        return [
          "secretAlert",
          line.alert,
          `leaked secret in ${line.alert.fullName}`,
        ];
      case "report":
        return [
          "vulnerabilityReport",
          line.report,
          `vulnerability report for ${line.report.fullName}`,
        ];
      case "runner":
        return [
          "offlineRunner",
          line.runner,
          `offline runner “${line.runner.name}”`,
        ];
      case "deployment":
        return [
          "failedDeployment",
          line.deployment,
          `failed deployment to ${line.deployment.environment} of ${line.deployment.fullName}`,
        ];
      case "scheduled":
        return [
          "scheduledFailure",
          line.run,
          `failed scheduled run of ${line.run.name} in ${line.run.fullName}`,
        ];
      case "missed":
        return [
          "missedSchedule",
          line.run,
          `missed scheduled run of ${line.run.name} in ${line.run.fullName}`,
        ];
      case "inactive":
        return [
          "inactiveSchedule",
          line.schedule,
          `turned-off schedule of ${line.schedule.name} in ${line.schedule.fullName}`,
        ];
      case "access":
        return ["accessChange", line.change, what(line.change)];
      case "mirror":
        return [
          "pushMirror",
          line.mirror,
          `failing push mirror of ${line.mirror.fullName}${forTheHost(line.mirror.host)}`,
        ];
      case "notification":
        return [
          "notification",
          line.notification,
          `notification about ${itemRef(line.notification)}`,
        ];
      case "token":
        // The organization stands where a repository's name does elsewhere.
        return [
          "expiringToken",
          { ...line.token, fullName: line.token.organization },
          `access token “${line.token.name}” in ${line.token.organization}`,
        ];
    }
  }

  // What was asked for here and the lists may not say yet, by item.
  let overrides = $state.raw<Record<string, Override>>({});
  const keyOf = (i: HideItem) => `${i.kind}|${i.forge}|${i.fullName}|${i.id}`;
  const rows = $derived(
    visible.map((line) => {
      const [kind, server, name] = hidingOf(line);
      // No id, no menu: there is nothing to name the item to the server by.
      const item: HideItem | undefined = server.hideId
        ? {
            kind,
            forge: server.forge as HideItem["forge"],
            fullName: server.fullName,
            id: server.hideId,
          }
        : undefined;
      return {
        line,
        key: line.key,
        kind,
        name,
        item,
        server,
        ...resolveHiding(server, item && overrides[keyOf(item)]),
      };
    }),
  );
  type Row = (typeof rows)[number];
  // An answer the lists agree with is dropped, so a later change of theirs, such
  // as a hide running out, shows.
  $effect(() => {
    const done = rows.flatMap(({ item, server }) => {
      const override = item && overrides[keyOf(item)];
      return override && isSettled(server, override) ? [keyOf(item)] : [];
    });
    if (done.length === 0) return;
    const next = { ...overrides };
    for (const key of done) delete next[key];
    overrides = next;
  });

  type Type = "pull" | "issue" | "branch" | "repo";
  const TYPES: { value: Type; label: string }[] = [
    { value: "pull", label: "Pull requests" },
    { value: "issue", label: "Issues" },
    { value: "branch", label: "Branches" },
    { value: "repo", label: "Repositories" },
  ];
  const typeOf = (line: Line): Type => {
    if (line.kind === "approval") return "pull" in line.of ? "pull" : "branch";
    if (line.kind === "notification")
      return line.notification.isPullRequest ? "pull" : "issue";
    return line.kind === "deployment" ||
      line.kind === "scheduled" ||
      line.kind === "missed" ||
      line.kind === "inactive"
      ? "branch"
      : "repo";
  };
  let picked = $state<Type | "">("");
  const everyOpen = $derived(rows.filter((r) => !r.hidden));
  const offered = $derived(
    TYPES.map((t) => ({
      ...t,
      n: everyOpen.filter((r) => typeOf(r.line) === t.value).length,
    })).filter((t) => t.n > 0),
  );
  // A type whose last line went is not offered, so it can't stay picked.
  const type = $derived(offered.some((t) => t.value === picked) ? picked : "");
  const ofType = (r: { line: Line }) => type === "" || typeOf(r.line) === type;
  const openRows = $derived(everyOpen.filter(ofType));
  const hiddenRows = $derived(rows.filter((r) => r.hidden && ofType(r)));

  const LIST_OF: Record<Exclude<Line["kind"], "approval">, MissingList> = {
    secret: "leaked-secrets",
    report: "vulnerability-reports",
    runner: "offline-runners",
    access: "access-changes",
    mirror: "push-mirrors",
    notification: "forge-notifications",
    deployment: "main-branches",
    scheduled: "main-branches",
    missed: "main-branches",
    inactive: "main-branches",
    token: "access-tokens",
  };
  // A pull request's wait comes with the board's pull requests, a branch's with
  // the default branches.
  const listOf = (line: Line): MissingList => {
    if (line.kind !== "approval") return LIST_OF[line.kind];
    return "pull" in line.of ? "waiting-approvals" : "main-branches";
  };
  const missing = $derived(
    missingSentence(
      unread,
      (list) => everyOpen.some((r) => listOf(r.line) === list),
      everyOpen.length > 0,
    ),
  );
  // A live region is announced only for what changes in it, and a list can be
  // unread before this card is drawn: the sentence goes in a frame later.
  let announcing = $state(false);
  onMount(() => {
    const frame = requestAnimationFrame(() => (announcing = true));
    return () => cancelAnimationFrame(frame);
  });
  // With a list unread and no line known, a number would claim too much.
  const count = $derived.by(() => {
    if (unread.length > 0 && everyOpen.length === 0) return "";
    return type === ""
      ? `${openRows.length}`
      : `${openRows.length} of ${everyOpen.length}`;
  });

  const open = $derived(openRows.length);
  // The lines that report nothing broken or exposed. Their rows are amber, and
  // so is the card when every open line is one. The server leaves the same
  // kinds out of the urgent count the bell turns red for.
  const WARNINGS: ReadonlySet<Line["kind"]> = new Set([
    "approval",
    "inactive",
    "missed",
    "notification",
    "token",
  ]);
  const onlyWarnings = $derived(
    everyOpen.length > 0 && everyOpen.every((r) => WARNINGS.has(r.line.kind)),
  );

  let showHidden = $state(false);
  const showingHidden = $derived(showHidden && hiddenRows.length > 0);

  // The name a tapped notification asks for a line by, where it can.
  const askable = (line: Line) => {
    switch (line.kind) {
      case "notification":
        return lineRef(line.notification);
      case "runner":
        return lineRefOf("runner", line.runner, line.runner.hideId);
      case "mirror":
        return lineRefOf("mirror", line.mirror, line.mirror.hideId);
      case "deployment": {
        const { deployment } = line;
        return lineRefOf("deployment", deployment, deployment.environment);
      }
      case "access":
        return line.key;
      default:
        return undefined;
    }
  };

  // The line a tapped notification asked for is scrolled to and focused, once.
  $effect(() => {
    if (!asked) return;
    const ref =
      "line" in asked
        ? asked.line
        : "accessId" in asked
          ? `access:${asked.accessId}`
          : lineRef(asked);
    const row = rows.find((r) => askable(r.line) === ref);
    if (!row) return;
    untrack(() => {
      picked = "";
      if (row.hidden) showHidden = true;
      onasked();
      void tick().then(() => {
        const found = document.querySelector<HTMLElement>(
          `[data-line="${CSS.escape(ref)}"]`,
        );
        found?.scrollIntoView({ block: "center" });
        found?.focus();
      });
    });
  });

  // What was last hidden, with what Undo would bring back, or what failed.
  let told = $state.raw<{ text: string; undo?: HideItem[] }>({ text: "" });
  let heading = $state<HTMLElement>();
  let undoButton = $state<HTMLButtonElement>();

  // One write at a time, so an Undo pressed early can't overtake its hide.
  let writes: Promise<unknown> = Promise.resolve();
  async function ask(
    items: HideItem[],
    override: Omit<Override, "pending">,
    send: () => Promise<boolean>,
  ): Promise<boolean> {
    const mine = { ...override, pending: true };
    const next = { ...overrides };
    for (const item of items) next[keyOf(item)] = mine;
    overrides = next;
    const sent = writes.then(send);
    writes = sent.catch(() => false);
    const ok = await sent;
    const after = { ...overrides };
    for (const item of items) {
      // A later answer for the same item stands.
      if (after[keyOf(item)] !== mine) continue;
      if (ok) after[keyOf(item)] = { ...mine, pending: false };
      else delete after[keyOf(item)];
    }
    overrides = after;
    return ok;
  }

  async function hide(targets: Row[], days?: number, kind?: HideKind) {
    const items = targets.flatMap((r) => r.item ?? []);
    const names = targets.map((r) => r.name);
    const said = { text: hiddenSentence(names, days, kind), undo: items };
    told = said;
    // A question nobody can see must not be left to answer.
    for (const { line } of targets) flows.get(line.key)?.cancel();
    const until = days ? inDays(days, Date.now()) : undefined;
    const sent = ask(items, { hidden: true, until }, () => onhide(items, days));
    await tick();
    undoButton?.focus();
    if (!(await sent) && told === said) {
      told = { text: "Couldn't hide. Try again." };
      await tick();
      heading?.focus();
    }
  }

  async function restore(items: HideItem[]) {
    const said = { text: "" };
    told = said;
    const sent = ask(items, { hidden: false }, () => onrestore(items));
    await tick();
    heading?.focus();
    if (await sent) {
      // With nothing left hidden, the next hide starts with the group closed.
      if (hiddenRows.length === 0) showHidden = false;
    } else if (told === said) {
      told = { text: "Couldn't restore. Try again." };
    }
  }

  const entry = (id: string, label: string, run: () => void) => ({
    id,
    label,
    pending: false,
    reason: "",
    run,
  });
  const hideable = $derived(openRows.filter((r) => r.item));
  const headingMenu = $derived<ActionsMenuItem[]>([
    entry("hide-all", `Hide all ${hideable.length}`, () => void hide(hideable)),
    entry(
      "hide-all-week",
      `Hide all ${hideable.length} for 7 days`,
      () => void hide(hideable, 7),
    ),
  ]);
  function lineMenu(row: Row): ActionsMenuItem[][] {
    const one = [
      entry("hide", "Hide this", () => void hide([row])),
      entry("hide-week", "Hide for 7 days", () => void hide([row], 7)),
    ];
    const kin = hideable.filter((r) => r.kind === row.kind);
    if (kin.length < 2) return [one];
    const label = `Hide all ${kin.length} ${KIND_PLURALS[row.kind]}`;
    const run = () => void hide(kin, undefined, row.kind);
    return [one, [entry("hide-kind", label, run)]];
  }
</script>

{#each notes as note (note.fullName)}
  <p class="needs-you-note" role="status">
    <strong>
      Push mirror of {note.fullName}{forTheHost(note.host)} works again.
    </strong>
    Synced just now.
  </p>
{/each}

{#snippet handRun(
  target: NonNullable<typeof running>["row"],
  ref: string,
  second: boolean,
)}
  {const starting = $derived(isHandRunSending(target))}
  {const started = $derived(isHandRunStarted(target, tickingNow()))}
  <button
    type="button"
    class={second
      ? "needs-you-second"
      : ["needs-you-rerun", { queued: started }]}
    aria-disabled={starting || started || undefined}
    onclick={() => starting || started || openRun(target, ref)}
  >
    {starting ? "Starting…" : started ? "Run started" : "Run workflow"}
    <span class="sr-only">{target.name} in {target.fullName}</span>
  </button>
{/snippet}

<!-- A missed row's last run can be rerun, as on the Scheduled runs tab. -->
{#snippet rowRerun(schedule: ScheduleLine, second: boolean)}
  {const signature = $derived(
    runSignature(schedule.row.lastRun?.url, schedule.row.lastRun?.finishedAt),
  )}
  {const attempt = $derived(
    scheduledRerunView(schedule.row, signature, tickingNow()),
  )}
  {#if scheduledRerunOffer(schedule.row, attempt).offer}
    {const word = $derived(
      attempt.queued ? "Rerun queued" : "Rerun failed checks",
    )}
    <button
      type="button"
      class={second
        ? "needs-you-second"
        : ["needs-you-rerun", { queued: attempt.queued }]}
      aria-disabled={attempt.queued || attempt.sending || undefined}
      onclick={() =>
        rerunScheduledRun(schedule.row, signature, schedules?.reread)}
    >
      {word}
      <span class="sr-only">
        {schedule.row.name} in {schedule.row.fullName}
      </span>
    </button>
  {/if}
{/snippet}

{#snippet item(row: Row)}
  {const line = $derived(row.line)}
  {const schedule = $derived(scheduleOf(line))}
  <li
    class={{
      "needs-you-sched": schedule,
      "needs-you-hidden": row.hidden,
      "needs-you-warned": WARNINGS.has(line.kind),
    }}
    data-approval={line.kind === "approval" ? line.key : undefined}
    {...askable(line) ? { "data-line": askable(line), tabindex: -1 } : {}}
  >
    <span class="needs-you-icon" aria-hidden="true">
      <svg viewBox="0 0 16 16" focusable="false">
        {#if line.kind === "approval"}
          <circle cx="8" cy="8" r="6" />
          <path d="M6.5 5.5v5M9.5 5.5v5" />
        {:else if line.kind === "secret"}
          <circle cx="5" cy="8" r="3" />
          <path d="M8 8h6.5M12 8v3M14.5 8v2" />
        {:else if line.kind === "mirror"}
          <path d="M2.5 8a5.5 5.5 0 0 1 9.4-3.9L13.5 5.5M13.5 2v3.5H10" />
          <path d="M13.5 8a5.5 5.5 0 0 1-9.4 3.9L2.5 10.5M2.5 14v-3.5H6" />
        {:else if line.kind === "deployment"}
          <circle cx="8" cy="8" r="6" />
          <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" />
        {:else if line.kind === "scheduled" || line.kind === "missed" || line.kind === "inactive" || line.kind === "token"}
          <circle cx="8" cy="8" r="6" />
          <path d="M8 4.5V8l2.5 1.5" />
        {:else if line.kind === "runner"}
          <rect x="2" y="2.5" width="12" height="4" rx="1" />
          <rect x="2" y="9.5" width="12" height="4" rx="1" />
          <path d="M5 4.5v.01M5 11.5v.01" />
        {:else if line.kind === "access"}
          {#if line.change.kind === "public"}
            <path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8z" />
            <circle cx="8" cy="8" r="2" />
          {:else if line.change.kind === "deployKey"}
            <circle cx="5" cy="8" r="3" />
            <path d="M8 8h6.5M12 8v3M14.5 8v2" />
          {:else}
            <circle cx="6" cy="5" r="2.5" />
            <path
              d="M1.5 14c0-2.7 2-4.5 4.5-4.5s4.5 1.8 4.5 4.5M13 4v4M11 6h4"
            />
          {/if}
        {:else if line.kind === "notification"}
          {#if line.notification.kind === "mention"}
            <circle cx="8" cy="8" r="2.5" />
            <path d="M10.5 8v1a2 2 0 0 0 4 0V8a6.5 6.5 0 1 0-3 5.5" />
          {:else if line.notification.kind === "assigned"}
            <circle cx="8" cy="5" r="2.5" />
            <path d="M3 14c0-2.8 2.2-4.5 5-4.5s5 1.7 5 4.5" />
          {:else}
            <path d="M1 8s2.5-4.5 7-4.5S15 8 15 8s-2.5 4.5-7 4.5S1 8 1 8z" />
            <circle cx="8" cy="8" r="2" />
          {/if}
        {:else}
          <path
            d="M8 1.5 13.5 3.5v4c0 3-2.3 5.6-5.5 7-3.2-1.4-5.5-4-5.5-7v-4z"
          />
          <path d="M8 5.5v3M8 10.5v.01" />
        {/if}
      </svg>
    </span>
    {#if line.kind === "approval"}
      {const since = $derived(waitingSince(line.approval))}
      <div class="needs-you-text">
        <p>
          <strong>{approvalTitle(line.runs)} on {line.where}.</strong>
          {runNames(line.runs)}.
          {#if since}<span class="needs-you-age">{ago(since)}</span>{/if}
        </p>
        {#if !row.hidden}
          <ApprovalAsk
            flow={flowOf(line)}
            forge={line.forge}
            repoUrl={"pull" in line.of
              ? (repoUrlOf(line.of.pull.url) ?? line.of.pull.url)
              : line.of.branch.url}
            base={"pull" in line.of ? line.of.pull.baseBranch : undefined}
            branch={"branch" in line.of ? line.of.branch.branch : undefined}
            onyes={(event) => approve(line, event)}
            oncancel={(event) => cancelApproval(line, event)}
          />
        {/if}
      </div>
    {:else if line.kind === "secret"}
      <p>
        <strong>Leaked secret in {line.alert.fullName}.</strong>
        {line.alert.secretType}. {SECRET_WORKS[line.alert.validity]} Revoke it where
        it was issued, then close the alert.
        <span class="needs-you-age">{ago(line.alert.createdAt)}</span>
      </p>
    {:else if line.kind === "runner"}
      {const waiting = $derived(waitingRuns(line.runner))}
      <p>
        <strong>Runner “{line.runner.name}” is offline.</strong>
        {#if waiting > 0}
          {waiting === 1 ? "1 run is" : `${waiting} runs are`} waiting for it.
        {:else}
          In {line.runner.fullName}.
        {/if}
        {seen(line.runner.offlineSince)}
      </p>
    {:else if line.kind === "deployment"}
      <p>
        <strong>
          Deployment to {line.deployment.environment} failed for {line
            .deployment.fullName}.
        </strong>
        {#if line.deployment.stillOn}Still on {line.deployment.stillOn}.{/if}
        {#if line.deployment.at}
          <span class="needs-you-age">{ago(line.deployment.at)}</span>
        {/if}
      </p>
    {:else if line.kind === "scheduled"}
      {const flow = $derived(copyOf(line.key, line.run))}
      <p>
        <strong>
          Scheduled run of “{line.run.name}” failed for {line.run.fullName}.
        </strong>
        {#if line.run.at}
          <span class="needs-you-age">{ago(line.run.at)}</span>
        {/if}
        <span class="needs-you-said" role="status">
          {flow.busy ? "Copying" : flow.status}
        </span>
        <span class="needs-you-said" role="status">{rerunWords(line.run)}</span>
        {const passed = $derived(
          passedByHand(line.run.lastRunByHand, tickingNow()),
        )}
        {#if schedule}
          <!-- The row's facts say what was run by hand. -->
          {#if handRunRefusal(schedule.row)}
            <span class="needs-you-said">
              Couldn’t start the workflow: {handRunRefusal(schedule.row)}
            </span>
          {/if}
        {:else if passed?.url}
          <a
            class="needs-you-passed"
            href={passed.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {passed.text}
          </a>
        {:else if passed}
          {passed.text}
        {/if}
      </p>
    {:else if line.kind === "inactive"}
      {const forge = $derived(forgeLabelOf(line.schedule.forge))}
      <p>
        <strong>
          Scheduled run of “{line.schedule.name}” turned off by {forge} for {line
            .schedule.fullName}.
        </strong>
        No activity for 60 days. Turn it on again on {forge}.
      </p>
    {:else if line.kind === "missed"}
      <p>
        <strong>
          Scheduled run of “{line.run.name}” missed for {line.run.fullName}.
        </strong>
        {missedWords(line.run)}
        {#if handRunRefusal(line.run)}
          <span class="needs-you-said">
            Couldn’t start the workflow: {handRunRefusal(line.run)}
          </span>
        {/if}
      </p>
    {:else if line.kind === "access"}
      <p>
        <strong>
          {#if line.change.kind === "public"}
            {line.change.fullName} is now public.
          {:else if line.change.kind === "deployKey"}
            New deploy key on {line.change.fullName}: "{line.change.subject}".
          {:else}
            {line.change.subject} can now access {line.change.fullName}.
          {/if}
        </strong>
        {#if line.change.kind === "public"}
          Anyone can read its code and history.
        {:else if line.change.kind === "deployKey"}
          {line.change.canWrite
            ? "It can write to the repository."
            : "It can only read the repository."}
        {:else}
          Added as a collaborator.
        {/if}
        <span class="needs-you-age">{ago(line.change.at)}</span>
      </p>
    {:else if line.kind === "mirror"}
      <p>
        <strong>
          Push mirror of {line.mirror.fullName}{forTheHost(line.mirror.host)} is failing.
        </strong>
        {line.mirror.error}
        {failingFor(line.mirror.failingSince)}
        {#if SAYS(outcomes[line.mirror.fullName])}
          <span class="needs-you-said" role="status">
            {SAYS(outcomes[line.mirror.fullName])}
          </span>
        {/if}
      </p>
    {:else if line.kind === "token"}
      <p>
        <strong>
          Access token “{line.token.name}” {expiryWords(
            line.token,
            tickingNow(),
          )}.
        </strong>
        {line.token.owner} in {line.token.organization}
        <span class="needs-you-age">{day(line.token.expiresAt)}</span>
      </p>
    {:else if line.kind === "notification"}
      <p>
        <strong>
          {NOTIFIED[line.notification.kind]}
          {itemRef(line.notification)}.
        </strong>
        {line.notification.title}
        <span class="needs-you-age">{ago(line.notification.at)}</span>
      </p>
    {:else}
      <p>
        <strong>
          New vulnerability report for {line.report.fullName}.
        </strong>
        {line.report.severity ? word(line.report.severity) : "Reported to you"},
        waiting for your answer.
        <span class="needs-you-age">{ago(line.report.createdAt)}</span>
      </p>
    {/if}
    {#if schedule}
      <div class="needs-you-facts">
        <schedule.Facts
          row={schedule.row}
          line={line.kind === "scheduled"
            ? "failed"
            : line.kind === "missed"
              ? "missed"
              : "off"}
          now={tickingNow()}
          stale={schedule.stale}
        />
      </div>
      <div class="needs-you-ci">
        <div class="ci-slot">
          <CiPill model={schedule.pill} onopen={schedule.checks} />
        </div>
      </div>
    {:else if ciOf(line)}
      {const ci = $derived(ciOf(line)!)}
      {const open = $derived(
        onchecks
          ? (opener?: HTMLElement) => onchecks?.(ci.of, opener)
          : undefined,
      )}
      <div class="needs-you-ci">
        {#if ci.branch}
          <!-- The pill's own name says it too. -->
          <span class="needs-you-ci-branch" aria-hidden="true">
            {ci.branch}
          </span>
        {/if}
        <div class="ci-slot">
          <CiPill model={ci.model} onopen={open} />
          <CiTally tally={ci.model.tally} onopen={open} />
        </div>
      </div>
    {/if}
    {#if row.hidden}
      <span class="needs-you-tag">
        <span class="needs-you-chip">{backIn(row.until, Date.now())}</span>
      </span>
    {/if}
    <span class="needs-you-actions">
      {#if line.kind === "approval"}
        {const flow = $derived(flowOf(line))}
        {#if !row.hidden && !flow.question}
          <button
            type="button"
            class="needs-you-approve"
            aria-disabled={flow.sending}
            onclick={(event) => flow.sending || askApproval(line, event)}
          >
            {flow.sending ? "Approving…" : approveLabel(line.runs)}
            <span class="sr-only">
              {line.runs.length === 1 ? runNames(line.runs) : ""} on {line.where}
            </span>
          </button>
        {/if}
        <a href={line.url} target="_blank" rel="noopener noreferrer">
          Open
          <span class="sr-only">{line.where}</span>
        </a>
      {:else if line.kind === "secret"}
        <a href={line.alert.url} target="_blank" rel="noopener noreferrer">
          Show
          <span class="sr-only">
            the leaked secret in {line.alert.fullName}
          </span>
        </a>
      {:else if line.kind === "runner"}
        <a href={line.runner.url} target="_blank" rel="noopener noreferrer">
          Open
          <span class="sr-only">
            the runners of {line.runner.fullName}
          </span>
        </a>
      {:else if line.kind === "deployment"}
        {#if line.deployment.url}
          <a
            href={line.deployment.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Open run
            <span class="sr-only">
              the failed deployment to {line.deployment.environment} of {line
                .deployment.fullName}
            </span>
          </a>
        {/if}
      {:else if line.kind === "scheduled"}
        {const flow = $derived(copyOf(line.key, line.run))}
        {const attempt = $derived(rerunView(line.run))}
        {#if line.run.rerun?.available && !attempt.failure?.blocked}
          {const word = $derived(
            attempt.queued ? "Rerun queued" : "Rerun failed checks",
          )}
          <button
            type="button"
            class={["needs-you-rerun", { queued: attempt.queued }]}
            aria-label={`${word}: ${scheduledRunName(line.run)}`}
            aria-disabled={attempt.queued || attempt.sending || undefined}
            onclick={() => rerun(line.run)}
          >
            {word}
          </button>
        {/if}
        {#if schedule?.row.runByHand?.available && !row.hidden}
          {@render handRun(
            schedule.row,
            branchOf(line.run),
            !!line.run.rerun?.available && !attempt.failure?.blocked,
          )}
        {/if}
        {#if line.run.url && !inPill(schedule, line.run.url)}
          <a href={line.run.url} target="_blank" rel="noopener noreferrer">
            Open run
            <span class="sr-only">
              the failed scheduled run of {line.run.name} in {line.run.fullName}
            </span>
          </a>
        {/if}
        <button
          bind:this={flow.button}
          type="button"
          aria-label={`Copy error details: ${scheduledRunName(line.run)}`}
          aria-disabled={flow.busy}
          aria-busy={flow.busy}
          onclick={() => copyDetails(flow, line.run)}
        >
          Copy error details
        </button>
      {:else if line.kind === "missed"}
        {const run = $derived(line.run)}
        {const canRun = $derived(
          schedule ? schedule.row.runByHand?.available : offers.offers(run),
        )}
        {#if !row.hidden && canRun}
          {@render handRun(run, run.branch, false)}
        {/if}
        {#if schedule}
          {@render rowRerun(schedule, !!canRun && !row.hidden)}
        {/if}
        {#if run.lastRunUrl && !inPill(schedule, run.lastRunUrl)}
          <a href={run.lastRunUrl} target="_blank" rel="noopener noreferrer">
            Last run
            <span class="sr-only">of {run.name} in {run.fullName}</span>
          </a>
        {/if}
        {#if run.url}
          <a href={run.url} target="_blank" rel="noopener noreferrer">
            Open workflow
            <span class="sr-only">{run.name} in {run.fullName}</span>
          </a>
        {/if}
      {:else if line.kind === "inactive"}
        {#if schedule?.row.runByHand?.available && !row.hidden}
          {@render handRun(schedule.row, branchOf(line.schedule), false)}
        {/if}
        {#if line.schedule.url}
          <a href={line.schedule.url} target="_blank" rel="noopener noreferrer">
            Open workflow
            <span class="sr-only">
              {line.schedule.name} in {line.schedule.fullName}
            </span>
          </a>
        {/if}
      {:else if line.kind === "access"}
        <a href={line.change.url} target="_blank" rel="noopener noreferrer">
          Open
          <span class="sr-only">
            {KIND_WORDS[line.change.kind]}
            {line.change.fullName}
          </span>
        </a>
      {:else if line.kind === "mirror"}
        <button
          type="button"
          class="needs-you-sync"
          disabled={syncing.includes(line.mirror.fullName)}
          onclick={() => sync(line.mirror)}
        >
          {#if syncing.includes(line.mirror.fullName)}
            Syncing…
          {:else if line.mirror.mirrors > 1}
            Sync all {line.mirror.mirrors} now
          {:else}
            Sync now
          {/if}
          <span class="sr-only">
            the push mirror of {line.mirror.fullName}
          </span>
        </button>
      {:else if line.kind === "notification"}
        <a
          href={line.notification.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open
          <span class="sr-only">{itemRef(line.notification)}</span>
        </a>
      {:else if line.kind === "token"}
        <a href={line.token.url} target="_blank" rel="noopener noreferrer">
          Open
          <span class="sr-only">
            the access tokens of {line.token.organization}
          </span>
        </a>
      {:else}
        <a href={line.report.url} target="_blank" rel="noopener noreferrer">
          Show
          <span class="sr-only">
            the vulnerability report in {line.report.fullName}
          </span>
        </a>
      {/if}
      {#if row.item && row.hidden}
        {const target = $derived(row.item)}
        <button
          type="button"
          class="needs-you-restore"
          onclick={() => restore([target])}
        >
          Restore
          <span class="sr-only">{row.name}</span>
        </button>
      {:else if row.item}
        <span class="needs-you-menu">
          <ActionsMenu
            label="More actions for {row.name}"
            groups={lineMenu(row)}
          />
        </span>
      {/if}
    </span>
    {#if line.kind === "scheduled"}
      {const flow = $derived(copyOf(line.key, line.run))}
      {#if flow.manual}
        <textarea
          bind:this={flow.field}
          class="pipeline-check-manual"
          readonly
          rows="6"
          aria-label={`Details to copy: ${scheduledRunName(line.run)}`}
          value={flow.manual}></textarea>
      {/if}
    {/if}
  </li>
{/snippet}

<section
  bind:this={list}
  class={[
    "needs-you",
    { "needs-you-quiet": open === 0, "needs-you-people": onlyWarnings },
  ]}
  aria-labelledby="needs-you-heading"
>
  <div class="needs-you-head">
    <h1 id="needs-you-heading" tabindex="-1" bind:this={heading}>
      Needs you <span class="needs-you-count">{count}</span>
    </h1>
    {#if hiddenRows.length > 0}
      <FilterToggle
        pressed={showingHidden}
        onclick={() => (showHidden = !showingHidden)}
      >
        {hiddenRows.length} hidden
      </FilterToggle>
    {/if}
    {#if hideable.length > 1}
      <ActionsMenu label="More actions for Needs you" groups={[headingMenu]} />
    {/if}
  </div>
  {#if TypeBar && offered.length > 1}
    <TypeBar
      label="Filter what needs you"
      name="Type"
      groupId="needs-you-type"
      options={offered}
      picked={type}
      results={openRows.length}
      onpick={(value) => (picked = value as Type | "")}
    />
  {/if}
  <p class="needs-you-announced sr-only" role="status">{spoken}</p>
  <!-- The live region stays, and is filled, so that it is announced. -->
  <div class={["needs-you-missing", { "needs-you-missing-empty": !missing }]}>
    <p role="status">{announcing ? missing : ""}</p>
    {#if missing}
      <button type="button" onclick={onretry}>Retry</button>
    {/if}
  </div>
  <div class={["needs-you-told", { "needs-you-told-empty": !told.text }]}>
    <span class="needs-you-said-hidden" role="status">{told.text}</span>
    {#if told.undo}
      {const undo = $derived(told.undo)}
      <button
        type="button"
        bind:this={undoButton}
        onclick={() => restore(undo)}
      >
        Undo
        <span class="sr-only">hiding</span>
      </button>
    {/if}
  </div>
  {#if showingHidden}
    <h2>Hidden ({hiddenRows.length})</h2>
    <ul>
      {#each hiddenRows as row (row.key)}
        {@render item(row)}
      {/each}
    </ul>
    {#if open > 0}<h2>Open ({open})</h2>{/if}
  {/if}
  {#if open > 0}
    <ul>
      {#each openRows as row (row.key)}
        {@render item(row)}
      {/each}
    </ul>
  {:else}
    <p class="needs-you-none">
      {#if unread.length > 0}
        Nothing else needs you right now.
      {:else}
        Nothing needs you right now. Problems in your repositories, and issues
        and pull requests where someone waits for you, show up here.
      {/if}
    </p>
  {/if}
</section>

{#if running && RunDialog}
  {const run = $derived(running)}
  <RunDialog
    row={run.row}
    startRef={run.ref}
    onsend={(name, ref) => send(run.row, name, ref)}
    onclose={() => (running = null)}
  />
{/if}

<style>
  .needs-you {
    background: var(--surface);
    border: 1px solid var(--critical);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    margin-bottom: 14px;
  }
  .needs-you > :global(.filter-bar) {
    margin: 0;
    background: none;
    border-width: 0 0 1px;
    border-radius: 0;
    box-shadow: none;
  }
  /* One group only, so Clear filters shares its line. */
  @media (width > 760px) {
    .needs-you > :global(.filter-bar > .filter-controls) {
      flex: 1 1 0 !important;
    }
    .needs-you > :global(.filter-bar > .result-bar) {
      flex: 0 0 auto !important;
      width: auto;
    }
  }
  .needs-you-missing:not(.needs-you-missing-empty) {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 18px;
    border-bottom: 1px solid var(--border);
    background: var(--warning-bg);
    color: var(--warning);
  }
  .needs-you-missing-empty p {
    margin: 0;
  }
  .needs-you-none {
    padding: 14px 18px;
    color: var(--ink-2);
  }
  .needs-you-quiet {
    border-color: var(--border);
  }
  .needs-you-people {
    border-color: var(--warning);
  }
  .needs-you-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px 12px;
    min-height: 44px;
    padding: 6px 18px;
    border-bottom: 1px solid var(--border);
  }
  .needs-you-head:has(+ .needs-you-told-empty:last-child) {
    border-bottom: 0;
  }
  h1 {
    flex: 1;
    margin: 0;
    font-size: 0.875rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-2);
  }
  h2 {
    margin: 0;
    padding: 8px 18px;
    border-top: 1px solid var(--border);
    font-size: 0.8125rem;
  }
  .needs-you-told {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 8px 18px;
    font-size: 0.8125rem;
  }
  .needs-you-told-empty {
    padding: 0;
  }
  h2 + ul,
  .needs-you-told:not(.needs-you-told-empty) + ul {
    border-top: 1px solid var(--border);
  }
  .needs-you-count,
  .needs-you-age {
    color: var(--ink-2);
    font-weight: 400;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 18px;
  }
  li + li {
    border-top: 1px solid var(--border);
  }
  .needs-you-icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    background: var(--critical);
    color: var(--ci-ink-on-fill);
  }
  svg {
    width: 18px;
    height: 18px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5px;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  p {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  .needs-you-age {
    margin-inline-start: 6px;
    white-space: nowrap;
  }
  a,
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-height: 32px;
    padding: 0 14px;
    border: 1px solid var(--control-border);
    border-radius: 6px;
    background: var(--surface);
    color: var(--ink);
    font: inherit;
    font-size: 0.8125rem;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }
  .needs-you-actions {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }
  /* The text to copy by hand takes a line of its own under the rest. */
  li:has(> textarea) {
    flex-wrap: wrap;
  }
  .needs-you-tag {
    flex: none;
  }
  .needs-you-chip {
    display: inline-block;
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    color: var(--ink-2);
    font-size: 0.75rem;
    font-weight: 600;
  }
  .needs-you-hidden p {
    color: var(--ink-2);
  }
  .needs-you-warned .needs-you-icon {
    background: var(--warning);
  }
  .needs-you-hidden .needs-you-icon {
    background: var(--surface-sunken);
    color: var(--ink-2);
  }
  .needs-you-text {
    flex: 1;
    min-width: 0;
  }
  .needs-you-ci {
    display: flex;
    flex: none;
    /* On a narrow phone the pill goes under the name, not over its room. */
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .needs-you-ci-branch {
    min-width: 0;
    max-width: 10rem;
    color: var(--ink-2);
    font-size: 0.75rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  /* One column for the pills, however wide a line's buttons are. */
  @media (width >= 1024px) {
    li:has(> .needs-you-ci) .needs-you-actions {
      min-width: 15.625rem;
    }
    /* Here the name shares the row, so it leaves the words their room. */
    .needs-you-ci-branch {
      max-width: 6rem;
    }
  }
  .needs-you-approve,
  .needs-you-rerun {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-ink);
  }
  .needs-you-rerun.queued {
    border-color: var(--control-border);
    background: var(--surface);
    color: var(--ink-2);
  }
  .needs-you-restore {
    border-color: var(--accent);
    color: var(--accent-text);
  }
  /* A schedule line: its sentence, and under it the Scheduled runs row's facts,
     pill and buttons. */
  li.needs-you-sched {
    position: relative;
    display: grid;
    grid-template-columns: 32px minmax(0, 1fr) 144px max-content;
    grid-template-areas:
      "icon text text text"
      "icon facts ci actions";
    align-items: center;
    gap: 6px 12px;
  }
  .needs-you-sched > .needs-you-icon {
    grid-area: icon;
  }
  .needs-you-sched > p {
    grid-area: text;
  }
  .needs-you-facts {
    grid-area: facts;
    display: grid;
    grid-template-columns: minmax(0, 280px) minmax(0, 1fr) 184px;
    gap: 6px 16px;
    align-items: center;
    min-width: 0;
    font-size: 0.78125rem;
  }
  .needs-you-sched > .needs-you-ci {
    grid-area: ci;
    padding: 0;
  }
  .needs-you-sched > .needs-you-tag {
    grid-column: 2;
    padding: 0;
  }
  .needs-you-sched > .needs-you-actions {
    grid-area: actions;
    display: grid;
    grid-template-columns: 180px max-content;
    grid-auto-flow: row dense;
    gap: 6px 8px;
    min-width: 0;
  }
  .needs-you-sched .needs-you-actions > :global(*) {
    grid-column: 1;
  }
  .needs-you-sched .needs-you-menu {
    grid-column: 2;
    grid-row: 1;
  }
  .needs-you-sched > textarea {
    grid-column: 2 / -1;
  }
  .needs-you-facts :global(:is(.mb-top, .mb-commit, .mb-who)) {
    display: flex;
    min-width: 0;
  }
  .needs-you-facts :global(.mb-top) {
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .needs-you-facts :global(:is(.mb-commit, .mb-who)) {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }
  .needs-you-facts :global(:is(.mb-name, .mb-forge)) {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .needs-you-facts :global(.mb-repo) {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    color: var(--ink);
    font-size: 0.875rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .needs-you-facts :global(.mb-line) {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
  }
  .needs-you-facts :global(:is(.mb-subject, .mb-meta)) {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .needs-you-facts :global(.mb-meta) {
    color: var(--ink-2);
  }
  .needs-you-facts :global(.mb-meta.sched-note) {
    color: var(--critical);
  }
  .needs-you-facts :global(.mb-sha) {
    font-family: "IBM Plex Mono", ui-monospace, monospace;
    font-size: 0.75rem;
  }
  .needs-you-facts :global(.mb-chip) {
    padding: 1px 8px;
    border-radius: 999px;
    background: var(--warning-bg);
    color: var(--warning);
    font-weight: 600;
  }
  /* Narrower, the pill and buttons take a column beside the words, and the menu
     the line's corner. */
  @media (width <= 1103px) {
    li.needs-you-sched {
      grid-template-columns: 32px minmax(0, 1fr) 180px;
      grid-template-areas:
        "icon text ci"
        "icon facts actions";
      align-items: start;
      padding-inline-end: 56px;
    }
    .needs-you-facts {
      grid-template-columns: minmax(0, 1fr);
    }
    .needs-you-sched > .needs-you-actions {
      grid-template-columns: minmax(0, 1fr);
      align-content: start;
    }
    .needs-you-sched .needs-you-menu {
      position: absolute;
      top: 8px;
      right: 8px;
    }
  }
  @media (width <= 480px) {
    li.needs-you-sched {
      grid-template-columns: 32px minmax(0, 1fr);
      grid-template-areas:
        "icon text"
        "facts facts"
        "ci ci"
        "actions actions";
      padding-inline-end: 12px;
    }
    .needs-you-sched > p {
      padding-inline-end: 44px;
    }
    .needs-you-sched > .needs-you-tag {
      grid-column: 1 / -1;
    }
  }
  /* A link in the line's words, not one of its buttons. */
  .needs-you-passed {
    display: flex;
    justify-content: flex-start;
    width: fit-content;
    min-height: 24px;
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent-text);
    font-weight: 400;
    text-decoration: underline;
    overflow-wrap: anywhere;
  }
  .needs-you-said {
    display: block;
    color: var(--ink-2);
  }
  .needs-you-note {
    margin: 0 0 14px;
    padding: 12px 18px;
    border: 1px solid var(--ok, var(--border));
    border-radius: var(--radius);
    background: var(--surface);
  }
  @media (max-width: 760px) {
    .needs-you-head,
    .needs-you-missing:not(.needs-you-missing-empty),
    .needs-you-none,
    .needs-you-told:not(.needs-you-told-empty),
    h2 {
      padding-inline: 12px;
    }
    li {
      gap: 10px;
      padding: 12px;
    }
    a,
    button {
      min-width: 44px;
      min-height: 44px;
    }
    .needs-you-passed {
      min-height: 44px;
    }
  }
  /* Short of that, a pill or a third button leaves the words no room beside
     them, so both go under the words. */
  @media (480px < width < 1024px) {
    li:has(> .needs-you-ci, > .needs-you-actions > :nth-child(3)) {
      flex-wrap: wrap;
      & > p,
      & > .needs-you-text {
        flex-basis: 0;
        flex-grow: 1;
      }
      & > .needs-you-ci,
      & > .needs-you-tag {
        flex-basis: 100%;
        padding-inline-start: 42px;
      }
      & > .needs-you-actions {
        flex-basis: 100%;
      }
    }
  }
  @media (width <= 480px) {
    li {
      flex-wrap: wrap;
    }
    li > p,
    .needs-you-text {
      flex-basis: 0;
      flex-grow: 1;
    }
    /* Under the text, past the icon and its gap. */
    .needs-you-ci,
    .needs-you-tag {
      flex-basis: 100%;
      padding-inline-start: 42px;
    }
    .needs-you-actions {
      flex-basis: 100%;
    }
  }
</style>
