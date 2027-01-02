<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import {
    createAccessChanges,
    createAccessTokens,
    createOfflineRunners,
    createPushMirrors,
    createReadOrder,
    failedScheduledRuns,
    hideNeedsYou,
    inactiveSchedules,
    missedScheduledRuns,
    isWaitingForRunner,
    noRunnerNotice,
    type HideItem,
    type LineKind,
    lineRefOf,
    NeedsYou,
    type MissingList,
    type NeedsYouList,
    pollWhileVisible,
    syncPushMirrors,
    unhideNeedsYou,
    waitingRunCount,
    type AccessChange,
    type ExpiringAccessToken,
    type ForgeNotification,
    type OfflineRunner,
    type PushMirror,
  } from "#lib/features/needs-you/index.js";
  import {
    createSecretAlerts,
    type SecretAlert,
  } from "#lib/data/secret-alerts.js";
  import {
    createVulnerabilityReports,
    type VulnerabilityReport,
  } from "#lib/data/vulnerability-reports.js";
  import { forgeNotices } from "#lib/forge-notices.svelte.js";
  import { KindFilter } from "#lib/features/filters/index.js";
  import { catchItemLinks, type ForgeItem } from "#lib/ui/in-app-links.js";
  import { PullRequestDetailsDialog } from "#lib/dialogs/index.js";
  import { detailsCache, detailsKey } from "#lib/data/details-cache.js";
  import { cachedKind, referenceTitle } from "#lib/features/changelog/index.js";
  import {
    followMainBranchPage,
    type PullRequest,
  } from "#lib/features/main-branches/index.js";
  import {
    branchDialogModel,
    sortMainBranches,
    withSnapshotRuns,
    type MainBranch,
    type MainBranches,
  } from "#lib/main-branches.js";
  import { lazyPipelineDialog } from "#lib/lazy-pipeline-dialog.svelte.js";
  import { createScheduleLines } from "./schedule-lines.svelte.js";
  import { pipelineTarget } from "#lib/pipeline-target.js";
  import { repoUrlOf } from "#lib/ui/repo-url.js";
  import { failedDeployments } from "#lib/main-branches-deployed.js";
  import { firstRefreshCallsForRead } from "#lib/data/first-refresh.js";
  import { firstRefresh } from "#lib/data/first-refresh.svelte.js";
  import { createConnection } from "#lib/data/connection.svelte.js";
  import {
    dashboardRead,
    retryDashboardRead,
  } from "#lib/data/dashboard-read.svelte.js";
  import {
    dashboardReadFailureMessage,
    failedRead,
  } from "#lib/data/dashboard-read-error.js";
  import { navCounts } from "#lib/nav-counts.svelte.js";
  import { dropFromAddress } from "#lib/features/details/index.js";
  import {
    parseAccessTarget,
    parseLineTarget,
    parseNoticeTarget,
    type NoticeTarget,
  } from "#lib/features/notifications/index.js";
  import { relativeTime } from "#lib/features/rows/index.js";
  import ListSkeleton from "#lib/ui/ListSkeleton.svelte";
  import ReadFailureAlert from "#lib/ReadFailureAlert.svelte";

  // The lists the server can name as unread, in the order it names them, and
  // the pull requests this page reads for their waiting approvals.
  const LISTS: readonly MissingList[] = [
    "leaked-secrets",
    "vulnerability-reports",
    "offline-runners",
    "access-changes",
    "push-mirrors",
    "forge-notifications",
    "main-branches",
    "access-tokens",
    "waiting-approvals",
  ];

  // The lists whose last read from this page failed, and why the first did.
  const failed = new SvelteSet<MissingList>();
  let failureText = $state("");

  // A fetch that records whether its list could be read.
  const reading =
    (list: MissingList) => async (url: string, init?: RequestInit) => {
      try {
        const res = await fetch(url, init);
        if (res.ok) failed.delete(list);
        else {
          failed.add(list);
          failureText = failedRead(res).message;
        }
        return res;
      } catch (err) {
        failed.add(list);
        failureText = dashboardReadFailureMessage(err as Error, false);
        throw err;
      }
    };

  let secretAlerts = $state.raw<SecretAlert[]>([]);
  const readSecretAlerts = createSecretAlerts(
    (alerts) => (secretAlerts = alerts),
    reading("leaked-secrets"),
  );
  let vulnerabilityReports = $state.raw<VulnerabilityReport[]>([]);
  const readVulnerabilityReports = createVulnerabilityReports(
    (reports) => (vulnerabilityReports = reports),
    reading("vulnerability-reports"),
  );
  // The line a tapped notification asked for (#8763, #8781, #8888). One that
  // the first list lacks has gone, and nothing takes the focus later.
  let asked = $state.raw<
    NoticeTarget | { line: string } | { accessId: string } | null
  >(null);
  function giveUp(kind: LineKind, listed: string[]) {
    if (
      asked &&
      "line" in asked &&
      asked.line.startsWith(`${kind}:`) &&
      !listed.includes(asked.line)
    )
      asked = null;
  }
  let offlineRunners = $state.raw<OfflineRunner[]>([]);
  const readOfflineRunners = createOfflineRunners((runners) => {
    offlineRunners = runners;
    giveUp(
      "runner",
      runners.map((r) => lineRefOf("runner", r, r.hideId)),
    );
  }, reading("offline-runners"));
  let accessChanges = $state.raw<AccessChange[]>([]);
  const readAccessChanges = createAccessChanges((changes) => {
    accessChanges = changes;
    const id = asked && "accessId" in asked ? asked.accessId : null;
    if (id && !changes.some((c) => c.id === id)) asked = null;
  }, reading("access-changes"));
  let pushMirrors = $state.raw<PushMirror[]>([]);
  const readPushMirrors = createPushMirrors((mirrors) => {
    pushMirrors = mirrors;
    giveUp(
      "mirror",
      mirrors.map((m) => lineRefOf("mirror", m, m.hideId)),
    );
  }, reading("push-mirrors"));
  let accessTokens = $state.raw<ExpiringAccessToken[]>([]);
  const readAccessTokens = createAccessTokens(
    (tokens) => (accessTokens = tokens),
    reading("access-tokens"),
  );
  // The notifications are the app's one copy, which the store keeps.
  const unlisten = forgeNotices.listen((list) => {
    const notice = asked && "number" in asked ? asked : null;
    if (
      notice &&
      !list.some(
        (n) =>
          n.forge === notice.forge &&
          n.fullName === notice.fullName &&
          n.number === notice.number,
      )
    )
      asked = null;
  });
  onDestroy(unlisten);

  // Failed deployments, failed and missed scheduled runs, and schedules turned
  // off, are read off the default branches.
  const connection = createConnection();
  let branchPage = $state.raw<MainBranches | null>(null);
  // An empty list read before the first refresh finished may only be unread.
  let emptyReadBeforeDone = false;
  // The stream's word stands over a read asked before it.
  const branchOrder = createReadOrder();
  const pullOrder = createReadOrder();
  const readBranches = async () => {
    const current = branchOrder.asked();
    const askedBeforeDone = firstRefresh.done !== true;
    const stillFilling = firstRefresh.done === false;
    try {
      const res = await reading("main-branches")("/api/v1/main-branches", {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;
      const list = (await res.json()) as MainBranches;
      if (current()) {
        branchPage = list;
        emptyReadBeforeDone = askedBeforeDone && list.branches.length === 0;
      }
      // The stream's rows, where they came after this read was asked.
      const rows = branchPage?.branches ?? [];
      // Rows can still be coming to a read asked while the first refresh runs.
      if (!stillFilling && firstRefresh.done !== false && rows.length)
        giveUp(
          "deployment",
          failedDeployments(rows).map((d) =>
            lineRefOf("deployment", d, d.environment),
          ),
        );
    } catch {
      // Recorded by the read.
    }
  };
  const branches = $derived(
    sortMainBranches(withSnapshotRuns(branchPage?.branches ?? []), "commit"),
  );
  const deployments = $derived(failedDeployments(branches));
  const scheduled = $derived(failedScheduledRuns(branches));
  const missed = $derived(missedScheduledRuns(branches));
  const inactive = $derived(inactiveSchedules(branches));

  // The pull requests of the board, drafts too: the number beside the avatar
  // counts a draft's waiting approval.
  let pulls = $state.raw<PullRequest[]>([]);
  const readPulls = async () => {
    const current = pullOrder.asked();
    try {
      const res = await reading("waiting-approvals")(
        "/api/v1/dashboard?includeDrafts=true",
        { headers: { Accept: "application/json" } },
      );
      if (!res.ok) return;
      const board = (await res.json()) as { pullRequests?: PullRequest[] };
      if (current()) pulls = board.pullRequests ?? [];
    } catch {
      // Recorded by the read.
    }
  };
  const readBoard = () => Promise.all([readBranches(), readPulls()]);

  const readLists = () =>
    Promise.all([
      forgeNotices.read(),
      readSecretAlerts(),
      readVulnerabilityReports(),
      readPushMirrors(),
      readOfflineRunners(),
      readAccessChanges(),
      readAccessTokens(),
    ]);

  let listsRead = $state(false);
  const count = $derived(navCounts.value?.needsYou);
  const unread = $derived(
    LISTS.filter(
      (l) =>
        failed.has(l) ||
        count?.unread.includes(l as NeedsYouList) ||
        (l === "forge-notifications" && !!forgeNotices.problem),
    ),
  );
  const nothing = $derived(
    [
      secretAlerts,
      vulnerabilityReports,
      offlineRunners,
      accessChanges,
      pushMirrors,
      forgeNotices.list,
      deployments,
      scheduled,
      missed,
      inactive,
      accessTokens,
      pulls.filter((p) => p.approval),
      branches.filter((b) => b.approval),
      branches.flatMap((b) => b.deploymentApprovals ?? []),
    ].every((list) => list.length === 0),
  );
  // With no line to show, a dashboard read that failed before any count means
  // nothing is known about what the server counts.
  const uncounted = $derived(
    !count &&
      (dashboardRead.state === "failed" || dashboardRead.lastError !== null),
  );
  const unreadable = $derived(
    nothing && (uncounted || unread.length === LISTS.length),
  );
  // An empty page is only said once the server has read each list too: until
  // then nothing may claim all is well.
  const ready = $derived(
    listsRead && !unreadable && (!nothing || !!count || unread.length > 0),
  );

  // Retry asks the forges again, not only this server's last answer.
  async function retry() {
    try {
      await fetch("/api/v1/needs-you/refresh", { method: "POST" });
    } catch {
      // The reads below say what can't be reached.
    }
    retryDashboardRead();
    await Promise.all([readLists(), readBoard()]);
  }
  // The server republishes after a hide, and the lists are asked for afresh so
  // the page agrees without waiting for that.
  async function answer(sent: Promise<boolean>) {
    const kept = await sent;
    if (kept) {
      void readLists();
      void readBoard();
    }
    return kept;
  }
  // A repository that syncs again is asked for afresh, so its line goes.
  async function syncMirrors(fullName: string) {
    const mirror = pushMirrors.find((m) => m.fullName === fullName);
    if (!mirror) return { result: "failed" as const };
    const result = await syncPushMirrors(mirror.forge, fullName);
    if (result.result !== "failed") void readPushMirrors();
    return result;
  }

  // The checks panel, from a line's CI pill or its "Review approvals".
  const pipeline = lazyPipelineDialog(() => pulls.length > 0);
  function openChecks(
    of: { pull: PullRequest } | { branch: MainBranch },
    opener?: HTMLElement,
  ) {
    void pipeline.ready(() => {
      // Approving in the panel changes the lines, whether or not the stream is up.
      const onClose = () => {
        opener?.focus();
        void readBoard();
      };
      if ("branch" in of) {
        const { forge, fullName, branch, runUrl, url } = of.branch;
        const latest = () =>
          branches.find((b) => b.forge === forge && b.fullName === fullName) ??
          of.branch;
        // The same fields the Branches page gives, bar its rerun control.
        pipeline.dialog?.open({
          ...pipelineTarget({ forge, fullName, branch, runUrl }),
          notice: () =>
            isWaitingForRunner(latest(), offlineRunners)
              ? noRunnerNotice
              : undefined,
          failureUrl: () => {
            const row = latest();
            return row.status === "failed" ? row.runUrl : undefined;
          },
          approve: { forge, fullName, repoUrl: url },
          cancel: { forge, fullName },
          pill: (checks) => branchDialogModel(latest(), checks),
          opener,
          onClose,
        });
        return;
      }
      const { forge, repo, number, headBranch, crossRepository, url } = of.pull;
      pipeline.dialog?.open({
        ...pipelineTarget({
          forge,
          fullName: repo,
          number,
          headBranch,
          crossRepository,
        }),
        approve: {
          forge,
          fullName: repo,
          number,
          repoUrl: repoUrlOf(url) ?? url,
          base: of.pull.baseBranch,
        },
        opener,
        onClose,
      });
    });
  }

  // The rows behind the schedule lines, and the checks panel their pills open.
  const schedules = createScheduleLines({
    onchecks: (target) =>
      void pipeline.ready(() =>
        pipeline.dialog?.open({
          ...target,
          onClose: () => {
            target.opener?.focus();
            schedules.reread();
          },
        }),
      ),
    branchOf: (forge, fullName) =>
      branches.find((b) => b.forge === forge && b.fullName === fullName)
        ?.branch ?? "",
  });
  $effect(() => schedules.want([...scheduled, ...missed, ...inactive]));
  $effect(() => schedules.poll());

  let detailsDialog = $state<PullRequestDetailsDialog>();
  // A plain click opens the item here; a modified or middle one is the
  // browser's (#6150).
  function openItem({ forge, repo, number, url }: ForgeItem, from: string) {
    const ref = { forge, repo, number };
    const kind = cachedKind(
      detailsCache.get(detailsKey({ ...ref, subject: "issue" })),
    );
    // No footer and no status of the row's own to draw.
    detailsDialog?.setChrome({
      status: null,
      feedback: null,
      option: null,
      actions: [],
    });
    detailsDialog?.open(
      { ...ref, subject: "issue", title: referenceTitle(kind, number), url },
      from,
    );
  }
  // The line that opened the dialog can be gone when it closes.
  const afterDetails = () => {
    void readLists();
    void tick().then(() => {
      if (document.activeElement === document.body)
        document.getElementById("needs-you-heading")?.focus();
    });
  };

  // Neither says when it changes: a runner coming back, or a notification
  // read on the forge.
  $effect(() => pollWhileVisible(readOfflineRunners));
  $effect(() => forgeNotices.poll());
  // A token comes into its window by the date alone, which no event says.
  $effect(() => pollWhileVisible(readAccessTokens, { every: 600_000 }));

  // Read again when the first refresh finishes, as Branches does.
  let lastDone: boolean | undefined;
  $effect(() => {
    const done = firstRefresh.done;
    if (firstRefreshCallsForRead(lastDone, done, emptyReadBeforeDone)) {
      emptyReadBeforeDone = false;
      untrack(() => void readBranches());
    }
    lastDone = done;
  });

  onMount(() => {
    const { search } = window.location;
    asked =
      parseNoticeTarget(search) ??
      parseLineTarget(search) ??
      parseAccessTarget(search);
    if (asked)
      for (const name of ["notice", "line", "access"]) dropFromAddress(name);
    void Promise.all([readLists(), readBoard()]).then(() => (listsRead = true));
    // A gap in the stream may have held a change to either.
    const catchUp = () => {
      void readBoard();
      void readLists();
    };
    const unfollow = followMainBranchPage({
      onPage: (next) => {
        branchOrder.streamed();
        branchPage = next;
      },
      onPulls: (next) => {
        pullOrder.streamed();
        pulls = next;
      },
      onDown: catchUp,
      onUp: catchUp,
      onNeedsYou: () => void readLists(),
      onStream: connection.hooks.streamDown,
    });
    const uncatch = catchItemLinks(() => branches, openItem);
    return () => {
      unfollow();
      uncatch();
    };
  });
</script>

<svelte:head>
  <title>Needs you — Forge Board</title>
  <meta
    name="description"
    content="Everything that waits on you, in one list."
  />
</svelte:head>

<div class="wrap">
  {#if ready}
    <NeedsYou
      typeBar={KindFilter}
      alerts={secretAlerts}
      reports={vulnerabilityReports}
      runners={offlineRunners}
      {deployments}
      {scheduled}
      {missed}
      {inactive}
      {schedules}
      waitingRuns={(runner) => waitingRunCount(runner, branches)}
      access={accessChanges}
      {accessTokens}
      {pulls}
      {branches}
      onchecks={openChecks}
      mirrors={pushMirrors}
      notifications={forgeNotices.list}
      {asked}
      {unread}
      onretry={() => void retry()}
      onasked={() => (asked = null)}
      onSync={syncMirrors}
      ago={relativeTime}
      onhide={(items: HideItem[], days?: number) =>
        answer(hideNeedsYou(items, days))}
      onrestore={(items: HideItem[]) => answer(unhideNeedsYou(items))}
    />
  {:else}
    <section class="needs-you-shell" aria-labelledby="needs-you-heading">
      <h1 id="needs-you-heading" tabindex="-1">Needs you</h1>
      {#if unreadable}
        <div class="failed">
          <ReadFailureAlert
            message={failureText || forgeNotices.problem || undefined}
            onretry={retry}
          />
        </div>
      {:else}
        <p class="sr-only" role="status">Loading what needs you</p>
        <ListSkeleton />
      {/if}
    </section>
  {/if}
</div>

{#if pipeline.view}
  <pipeline.view bind:this={pipeline.dialog} />
{/if}

<PullRequestDetailsDialog
  bind:this={detailsDialog}
  onClosed={afterDetails}
  trackedRepo={(forge, repo) =>
    branches.some(
      (b) =>
        b.forge === forge && b.fullName.toLowerCase() === repo.toLowerCase(),
    )}
/>

<style>
  .needs-you-shell {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }
  h1 {
    display: flex;
    align-items: center;
    min-height: 44px;
    margin: 0;
    padding: 6px 18px;
    border-bottom: 1px solid var(--border);
    font-size: 0.875rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--ink-2);
  }
  .failed {
    padding: 14px 18px;
  }
  .failed :global(.error-banner) {
    margin: 0;
  }
  @media (max-width: 760px) {
    h1,
    .failed {
      padding-inline: 12px;
    }
  }
</style>
