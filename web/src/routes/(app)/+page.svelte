<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import { afterNavigate } from "$app/navigation";
  import {
    DEFAULT_SCHEDULE_FILTER,
    repoKey,
    type ScheduleFilter,
    type ScheduledRead,
    type ScheduledRow,
    ScheduledRuns,
    scheduleFilterFrom,
    scheduleFilterTo,
  } from "#lib/features/scheduled-runs/index.js";
  import Tabs from "#lib/Tabs.svelte";
  import { loadDeploymentsPanel } from "#lib/features/deployments/index.js";
  import {
    branchesTabCount,
    deploymentsTabCount,
    scheduledTabCount,
  } from "#lib/branch-tab-counts.js";
  import {
    forgeLabelOf,
    forgeIds,
    registerForgeCapabilities,
  } from "#lib/data/forges.js";
  import NoForgeConnected from "#lib/ui/NoForgeConnected.svelte";
  import SectionHeader from "#lib/SectionHeader.svelte";
  import InfoButton from "#lib/ui/InfoButton.svelte";
  import { pipelineTarget } from "#lib/pipeline-target.js";
  import { runSignature } from "#lib/dialogs/index.js";
  import type { Check } from "#lib/data/pipeline-checks.js";
  import {
    healthFacts,
    splitStaleRows,
    startingRowsBanner,
  } from "#lib/data/forge-starting.js";
  import {
    announceCauses,
    type CausesSeen,
  } from "#lib/page/cause-announcement.js";
  import CiPill from "#lib/ui/CiPill.svelte";
  import ForgeBadge from "#lib/ForgeBadge.svelte";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import CiTally from "#lib/ui/CiTally.svelte";
  import CommitHash from "#lib/ui/CommitHash.svelte";
  import { splitRefs } from "#lib/page/commit-refs.js";
  import { domSafeId } from "#lib/data/pull-key.js";
  import {
    createAskLedger,
    readReferenceStates,
    referenceName,
    referenceStateKey,
    stateWord,
    type ReferenceAsk,
    type ReferenceStateName,
  } from "#lib/data/reference-states.js";
  import { onReferenceClick } from "#lib/ui/reference-links.js";
  import { catchItemLinks, type ForgeItem } from "#lib/ui/in-app-links.js";
  import { cachedKind, referenceTitle } from "#lib/features/changelog/index.js";
  import { detailsCache, detailsKey } from "#lib/data/details-cache.js";
  import {
    AdvisoriesDialog,
    AdvisoriesNotice,
    type AdvisoryRead,
    approvalMarkLabel,
    branchCauses,
    branchSubject,
    createBranchRerun,
    deploymentMarkLabel,
    followMainBranchPage,
    scheduledMark,
    unreleasedLine,
    type UnreleasedPull,
  } from "#lib/features/main-branches/index.js";
  import { createRedrawGuard } from "#lib/page/redraw-guard.js";
  import { forgeLockReason } from "#lib/data/forge-lock.js";
  import { formatTime } from "#lib/time.svelte.js";
  import {
    branchesAwaitingFlag,
    branchesLoading,
    firstRefreshCallsForRead,
    firstRefreshPending,
  } from "#lib/data/first-refresh.js";
  import { wireClearBox } from "#lib/ui/clear-box.js";
  import { firstRefresh } from "#lib/data/first-refresh.svelte.js";
  import {
    setBranchNavCount,
    setLeakedSecrets,
  } from "#lib/nav-counts.svelte.js";
  import PermissionsNotice from "#lib/page/PermissionsNotice.svelte";
  import {
    dismissedNotices,
    dismissNotice,
    noticeKey,
    readUnaccepted,
    type UnacceptedAccount,
  } from "#lib/data/unaccepted-permissions.js";
  import type { PipelineTarget } from "#lib/dialogs/index.js";
  import { type RunTarget, runTarget } from "#lib/run-checks-source.js";
  import { lazyPipelineDialog } from "#lib/lazy-pipeline-dialog.svelte.js";
  import { BRANCH_ROW_CANDIDATES } from "#lib/ui/address-focus.js";
  import { drawnFallback } from "#lib/ui/dom.js";
  import FilterGroup from "#lib/ui/FilterGroup.svelte";
  import EmptyResults from "#lib/ui/EmptyResults.svelte";
  import {
    DateFilters,
    emptyView,
    StatusPills,
    resultBarSentence,
    resultBarText,
  } from "#lib/features/filters/index.js";
  import SearchActions from "#lib/ui/SearchActions.svelte";
  import { createFilterSheet } from "#lib/ui/filter-sheet.js";
  import FilterSheet from "#lib/ui/FilterSheet.svelte";
  import SortSelect from "#lib/ui/SortSelect.svelte";
  import {
    AUTHOR_CONFIG,
    joinLabels,
    mountPickFilter,
    parsePick,
    type PickFilterControl,
  } from "#lib/label-filter.js";
  import { focusTitleSearchOnSlash } from "#lib/ui/title-search-shortcut.js";
  import FilterPill from "#lib/FilterPill.svelte";
  import PollingOnlyNotice from "#lib/PollingOnlyNotice.svelte";
  import { dashboardRead } from "#lib/data/dashboard-read.svelte.js";
  import {
    isPollingOnly,
    pollingFilterHolds,
    pollingOnlyCount,
    pollingOnlyKeys,
    scopeToPolling,
  } from "#lib/data/polling-only.js";
  import ActivityDate from "#lib/ui/ActivityDate.svelte";
  import AttrChip from "#lib/ui/AttrChip.svelte";
  import FailedJobChips from "#lib/ui/FailedJobChips.svelte";
  import AttrIcon from "#lib/ui/AttrIcon.svelte";
  import { deployedLine } from "#lib/main-branches-deployed.js";
  import { PullRequestDetailsDialog } from "#lib/dialogs/index.js";
  import FirstRefreshStatus from "#lib/FirstRefreshStatus.svelte";
  import ListSkeleton from "#lib/ui/ListSkeleton.svelte";
  import LiveControl from "#lib/LiveControl.svelte";
  import { goToSignIn } from "#lib/data/sign-in.js";
  import { AuthorAndTimes, relativeTime } from "#lib/features/rows/index.js";
  import ListPager from "#lib/ui/ListPager.svelte";
  import { createTitleHover } from "#lib/ui/title-hover.js";
  import { createConnection } from "#lib/data/connection.svelte.js";
  import ReadFailureAlert from "#lib/ReadFailureAlert.svelte";
  import {
    BackendStatusError,
    dashboardReadFailureMessage,
  } from "#lib/data/dashboard-read-error.js";
  import {
    applyServerState,
    currentPage,
    hasTouched,
    leavePage,
    loadState,
    readCookieState,
    touchKey,
    loadStateFromServer,
    saveState,
    type SharedFilterState,
  } from "#lib/filters.js";
  import {
    ago,
    applyFilter,
    withAlerts,
    branchTimes,
    isStale,
    mainBranchClaim,
    sortMainBranches,
    MAIN_SORT_OPTIONS,
    mainSortFrom,
    pageOfRows,
    type MainSort,
    DEFAULT_FILTER,
    duration,
    chipCounts,
    offeredStatuses,
    authorOptions,
    sharedAuthor,
    branchChoiceGroups,
    committedOffered,
    isFiltered,
    filterFromState,
    filterToState,
    httpHref,
    advisoryPill,
    advisoryCoverageByForge,
    advisoryPillOpensDialog,
    offeredAdvisories,
    type AdvisoryFilter,
    type ReleaseFilter,
    advisoryReasonNeedsGrant,
    advisoryUnknownReason,
    advisoryRowUnreadable,
    advisoryRowHint,
    type MainBranch,
    type MainBranches,
    type MainBranchFilter,
    type NeedsFilter,
    branchNavCount,
    branchKey,
    type BranchPill,
    countMainBranches,
    STATUS_LABEL,
    branchDialogModel,
    branchRowModel,
    type StatusPill,
    type ForgeFilter,
    rowsToWatch,
    repoCounts,
    supersedes,
    withLiveJobs,
    withSnapshotRuns,
    searchMarks,
  } from "#lib/main-branches.js";
  import {
    createPackages,
    withPackageTypes,
    packagePills,
    type PublishedPackage,
  } from "#lib/main-branch-packages.js";
  import PackagePill from "#lib/ui/PackagePill.svelte";
  import RefChip from "#lib/ui/RefChip.svelte";
  import Marked from "#lib/ui/Marked.svelte";
  import StateRail from "#lib/ui/StateRail.svelte";
  import { createMarkFlash } from "#lib/ui/mark-flash.js";
  import { fitMarkedCuts } from "#lib/ui/fit-marked-cuts.js";
  import { sliceMarks } from "#lib/ui/search-marks.js";
  import {
    createOfflineRunners,
    alertPillText,
    isWaitingForRunner,
    noRunnerNotice,
    pollWhileVisible,
    runnerHolding,
    waitedFor,
    waitingSince,
    type OfflineRunner,
  } from "#lib/features/needs-you/index.js";
  import { BACKGROUND_READ_HEADER } from "#lib/data/presence-browser.js";
  import {
    createSecretAlerts,
    leakedKeyCount,
    secretsOf,
    type SecretAlert,
  } from "#lib/data/secret-alerts.js";
  import {
    codeAlertsOf,
    createCodeScanningAlerts,
    type CodeScanningAlert,
  } from "#lib/data/code-scanning-alerts.js";
  import {
    reportsOf,
    createVulnerabilityReports,
    type VulnerabilityReport,
  } from "#lib/data/vulnerability-reports.js";
  import NeedsYouChip from "#lib/ui/NeedsYouChip.svelte";
  import { forgeNotices } from "#lib/forge-notices.svelte.js";
  import { checkFeed } from "#lib/check-feed.js";
  import { createWarmer, intentOn } from "#lib/page/prefetch.js";
  import { dropFromAddress } from "#lib/features/details/index.js";
  import {
    movedTapAddress,
    parseTapTarget,
    type TapTarget,
  } from "#lib/features/notifications/index.js";
  import {
    advisoriesReadInFlight,
    type WarmedChecks,
    warmAdvisories,
    warmChecks,
  } from "#lib/page/pill-prefetch.js";
  import { createRowWatcher } from "#lib/row-watcher.js";

  let data = $state<MainBranches | null>(null);
  // What a row says about its repository besides its own run.
  let secretAlerts = $state.raw<SecretAlert[]>([]);
  // False until the first read lands, so the Branches key keeps the snapshot's
  // count instead of being overridden by the empty default.
  let secretAlertsLoaded = $state(false);
  const readSecretAlerts = createSecretAlerts((alerts) => {
    secretAlerts = alerts;
    secretAlertsLoaded = true;
  });
  let vulnerabilityReports = $state.raw<VulnerabilityReport[]>([]);
  let vulnerabilityReportsLoaded = $state(false);
  const readVulnerabilityReports = createVulnerabilityReports((reports) => {
    vulnerabilityReports = reports;
    vulnerabilityReportsLoaded = true;
  });
  let codeAlerts = $state.raw<CodeScanningAlert[]>([]);
  let codeAlertsLoaded = $state(false);
  const readCodeAlerts = createCodeScanningAlerts((alerts) => {
    codeAlerts = alerts;
    codeAlertsLoaded = true;
  });
  let offlineRunners = $state.raw<OfflineRunner[]>([]);
  const readOfflineRunners = createOfflineRunners(
    (runners) => (offlineRunners = runners),
  );
  // The package versions webhooks reported; a row keeps those of its release.
  // Null until read, so a saved package pick doesn't empty the list first.
  let packages = $state.raw<PublishedPackage[] | null>(null);
  const readPackages = createPackages((list) => (packages = list));
  const readRowFacts = () => {
    readSecretAlerts();
    readVulnerabilityReports();
    readCodeAlerts();
    readOfflineRunners();
    readPackages();
  };
  // What the failed read says, in the wording the other pages use (#3272).
  let failure = $state<string | null>(null);
  // The rerun control could not be redrawn on the last poll.
  let redrawFailed = $state(false);
  let loading = $state(true);
  let filter = $state<MainBranchFilter>({ ...DEFAULT_FILTER });
  const pipeline = lazyPipelineDialog(() => true);
  let advisories = $state<AdvisoriesDialog>();
  // An open advisories dialog follows the rows on the board (#6992).
  $effect(() => {
    const rows = data?.branches ?? [];
    const alerts = secretAlerts;
    const reports = vulnerabilityReports;
    const scanning = codeAlerts;
    untrack(() => advisories?.follow(rows, alerts, reports, scanning));
  });
  // The branch whose dialog is open, to follow its row from each refresh.
  let openRow: MainBranch | null = null;
  const rerun = createBranchRerun({
    // The forge sends no event for the new attempt, so read the list again, twice.
    onQueued: (t) => void checkFeed.refresh(branchSubject(t)),
    // The row's own cue (#8423) holds while its commit, run and status do.
    rowSignature: (t) => {
      const row = data?.branches.find(
        (x) => x.forge === t.forge && x.fullName === t.fullName,
      );
      return row
        ? [row.commit?.sha ?? "", row.runUrl ?? "", row.status].join("|")
        : "";
    },
    onChange: () => rerunTick++,
  });
  // Bumped when a queued rerun starts or ends, so the rows read it again.
  let rerunTick = $state(0);
  const rerunQueued = (b: MainBranch) => {
    void rerunTick;
    return rerun.queued(b);
  };
  const REDRAW_NOTE =
    "The rerun control could not be updated, so it may be out of date. Reload the page if it looks wrong.";
  // The same note inside the open dialog, where a screen reader user is; the
  // page behind it is inert. Always mounted, so filling it is announced.
  let dialogNote: HTMLElement | null = null;
  $effect(() => {
    // Read first, so the effect depends on it even while no dialog is open.
    const failed = redrawFailed;
    if (!dialogNote) return;
    dialogNote.hidden = !failed;
    dialogNote.textContent = failed ? REDRAW_NOTE : "";
  });
  const redrawGuard = createRedrawGuard((err) =>
    console.error("The rerun control could not be redrawn", err),
  );

  // The server's first refresh after a restart has not finished (#1672): the
  // list is empty because nothing is read yet, not because nothing is tracked.
  const pending = $derived(
    branchesLoading(firstRefresh, data?.branches.length ?? 0),
  );
  // The same list, kept as state so the open row is read from it: the pill, the
  // chips and the nav pill then fold the one job list the dialog shows.
  let liveChecks = $state<{ key: string; checks: Check[] } | null>(null);
  // The job lists of the rows watched on the stream, by row key (#2885). A new
  // map on every change, since a Map in state does not notice a set.
  let rowChecks = $state<Map<string, Check[]>>(new Map());
  // The dialog's list wins for its row: it is the list the dialog shows.
  const liveLists = $derived(
    liveChecks
      ? new Map(rowChecks).set(liveChecks.key, liveChecks.checks)
      : rowChecks,
  );

  // Every row with runs is read from them and then sorted, and each watched row
  // and the open dialog's row is read from its live jobs: the row keeps its
  // place, and the pill, the chips, the filter and the nav pill all count it
  // one way.
  let sort = $state<MainSort>("commit");
  const refreshed = $derived(
    sortMainBranches(withSnapshotRuns(data?.branches ?? []), sort),
  );
  const branches = $derived(withLiveJobs(refreshed, liveLists));
  // Repos that refresh on a schedule (#4028), from the layout's dashboard read.
  const pollingRepos = $derived(
    (dashboardRead.data?.repos ?? []) as Parameters<typeof isPollingOnly>[0][],
  );
  const pollingCount = $derived(pollingOnlyCount(pollingRepos));
  const pollingKeys = $derived(pollingOnlyKeys(pollingRepos));
  let onlyPolling = $state(false);
  // The last polling repo got a hook: the pill is gone, so the filter goes too
  // (#4786).
  $effect(() => {
    if (!pollingFilterHolds(onlyPolling, pollingCount)) onlyPolling = false;
  });
  // The rows the filter bar works over: "Polling only" is a choice of its own,
  // so the rows, the chips offered and their counts all start from these.
  // What the Alerts filter counts besides advisories.
  const alertLists = $derived({
    secrets: secretAlertsLoaded ? secretAlerts : null,
    reports: vulnerabilityReportsLoaded ? vulnerabilityReports : null,
    code: codeAlertsLoaded ? codeAlerts : null,
  });
  const scoped = $derived(
    withAlerts(
      scopeToPolling(
        withPackageTypes(branches, packages),
        onlyPolling,
        pollingKeys,
      ),
      alertLists,
    ),
  );
  const visible = $derived(applyFilter(scoped, filter));
  // The list is drawn a page at a time (#6162). Any change to what it lists or
  // to its order starts over at page 1.
  let pageSize = $state(25);
  let sizeChosen = $state(false);
  const listed = $derived(
    [
      filter.status,
      filter.forge,
      filter.advisories,
      filter.release,
      filter.package,
      filter.query,
      filter.author,
      filter.committed,
      onlyPolling,
      sort,
      pageSize,
    ].join("\n"),
  );
  let pageNumber = $derived.by(() => {
    void listed;
    return 1;
  });
  const shown = $derived(pageOfRows(visible, pageNumber, pageSize));
  // Said after a press on the pager, as on the other lists.
  let pageNote = $derived.by(() => {
    void listed;
    return "";
  });
  function setPage(to: number) {
    pageNumber = to;
    pageNote = `Page ${to} of ${shown.pages}`;
  }
  // The rows to watch are chosen from the snapshot's pills, not the live ones: a
  // row whose live pill left the filter would be let go, read the snapshot
  // again, come back and flap. They are the first rows of the page shown, up to
  // the stream's cap less the dialog's slot; the rest keep the snapshot's pill.
  const watchedRows = $derived(
    rowsToWatch(
      pageOfRows(
        applyFilter(
          withAlerts(
            scopeToPolling(
              withPackageTypes(refreshed, packages),
              onlyPolling,
              pollingKeys,
            ),
            alertLists,
          ),
          filter,
        ),
        pageNumber,
        pageSize,
      ).rows,
    ),
  );
  const rowWatcher = createRowWatcher({
    feed: checkFeed,
    onChecks: (key, checks) => {
      rowChecks = new Map(rowChecks).set(key, checks);
    },
    onDrop: (key) => {
      if (!rowChecks.has(key)) return;
      const next = new Map(rowChecks);
      next.delete(key);
      rowChecks = next;
    },
  });
  $effect(() => {
    const wanted = watchedRows;
    untrack(() => rowWatcher.set(wanted));
  });
  const chips = $derived(chipCounts(scoped, filter));
  // What every row left by the other filters shares, shown in place of All.
  const groups = $derived(branchChoiceGroups(scoped, filter, chips));
  // One pill for each type some row carries, and the picked one.
  const packageTypes = $derived(
    [
      ...new Set([
        ...scoped.flatMap((b) => b.packageTypes ?? []),
        ...(["all", "none"].includes(filter.package) ? [] : [filter.package]),
      ]),
    ].sort((a, z) => a.localeCompare(z)),
  );
  // The Author pick is the list pages' own control (#6163). It hides only with
  // no author to list and none picked (#6171).
  const authors = $derived(authorOptions(scoped, filter));
  const ages = $derived(committedOffered(scoped, filter));
  let authorControl = $state.raw<PickFilterControl>();
  let authorHost = $state.raw<HTMLElement>();
  function wireAuthors(host: HTMLElement) {
    const control = mountPickFilter(
      host,
      {
        ...AUTHOR_CONFIG,
        hint: "Shows branches last committed to by any of the ticked authors.",
        emptyText: "No authors on these branches.",
      },
      (next) => {
        filter.author = joinLabels(next);
        save(["author"]);
      },
    );
    authorHost = host;
    authorControl = control;
    return () => {
      control.destroy();
      authorControl = undefined;
    };
  }
  $effect(() => {
    if (!authorControl || !authorHost) return;
    const picked = parsePick(filter.author);
    authorControl.render(authors, picked, sharedAuthor(scoped, filter));
    authorHost.hidden = !(
      picked.length > 0 ||
      authors.length > 0 ||
      authorHost.contains(document.activeElement)
    );
  });
  // An alerts choice no row would show under is dimmed (#1427).
  const statusOffered = $derived(offeredStatuses(scoped, filter));
  // Every forge set up, so only configuration hides the group (#6171).
  const configuredForges = $derived(forgeIds());
  const advisoryOffered = $derived(offeredAdvisories(scoped, filter));
  // The forges whose advisories can't be read at all, each with the one cause
  // its rows share, so the notices come from the rows, not from a forge's name.
  const advisoryStateByForge = $derived(advisoryCoverageByForge(branches));
  // What accounts have not accepted, read once per visit.
  let unaccepted = $state<UnacceptedAccount[]>([]);
  let dismissed = $state<string[]>([]);
  const permissionNotices = $derived(
    unaccepted.filter((a) => !dismissed.includes(noticeKey(a))),
  );
  async function dismissPermissions(account: UnacceptedAccount) {
    dismissNotice(account, localStorage);
    dismissed = [...dismissed, noticeKey(account)];
    await tick();
    document.getElementById(drawnFallback(BRANCH_ROW_CANDIDATES))?.focus();
  }
  // A forge's advisories notice gives way to the permissions one when it could
  // only repeat it: a grant is the fix, and that grant is listed.
  const saidByPermissions = (
    forge: string,
    reason: ReturnType<typeof advisoryUnknownReason>,
  ) =>
    (!reason || advisoryReasonNeedsGrant(reason)) &&
    permissionNotices.some(
      (a) =>
        a.forge === forge &&
        a.permissions.some((p) => p.name === "vulnerability_alerts"),
    );
  const advisoryNotices = $derived(
    Object.entries(advisoryStateByForge)
      .filter(([, state]) => state === "none")
      .map(([forge]) => ({
        forge,
        reason: advisoryUnknownReason(branches, forge),
      }))
      .filter((n) => !saidByPermissions(n.forge, n.reason)),
  );
  const staleSplit = $derived(
    splitStaleRows(branches.filter(isStale), data?.forges),
  );
  // A forge that is down is the live status details' to say, as on the other
  // pages (#7196).
  const staleRows = $derived(staleSplit.outage);
  const startingRows = $derived(staleSplit.starting);
  const staleSince = $derived(
    staleRows
      .map((b) => b.staleSince)
      .filter((s): s is string => !!s)
      .sort()[0] ?? null,
  );
  // The server sends rows and no tally: the nav pill and the page's empty and
  // all-green states count every branch, whatever the filter (#5540).
  const counts = $derived(countMainBranches(branches));
  // The search and filters are drawn, so the heading is the top of their panel.
  const barShown = $derived(
    !pending &&
      !loading &&
      !failure &&
      !!data &&
      !branchesAwaitingFlag(firstRefresh.settled, counts.total) &&
      counts.total > 0,
  );
  const allGreen = $derived(counts.total > 0 && counts.passed === counts.total);
  // The result count, worded as the other lists' is (#4288). The polite region
  // says it when it changes, and not for the first one.
  const resultArgs = $derived([
    visible.length,
    counts.total,
    "repositories",
    isFiltered(filter) || onlyPolling,
  ] as const);
  const result = $derived(resultBarText(...resultArgs));
  let resultNote = $state("");
  let lastResult: string | undefined;
  $effect(() => {
    if (!data) return;
    const sentence = resultBarSentence(...resultArgs);
    if (lastResult !== undefined && lastResult !== sentence)
      resultNote = sentence;
    lastResult = sentence;
  });
  // The pill in the header folds the same rows as the chips below it, and moves
  // with them when the open dialog's jobs do. The write reads the pill's own
  // state, so it is untracked: otherwise it would run again on its own write.
  $effect(() => {
    if (!data || firstRefreshPending(firstRefresh.done)) return;
    const nav = branchNavCount(counts);
    untrack(() => setBranchNavCount(nav));
  });

  // The key beside the Branches link counts the same list the page draws.
  $effect(() => {
    const n = leakedKeyCount(secretAlertsLoaded, secretAlerts);
    untrack(() => setLeakedSecrets(n));

    return () => setLeakedSecrets(null);
  });

  const rowKey = branchKey;

  // The open dialog's checks, as the stream last sent them.
  let dialogChecks: Check[] = [];

  // The newest copy of a row, since the dialog outlives the polls.
  const latest = (b: MainBranch) =>
    data?.branches.find(
      (x) => x.forge === b.forge && x.fullName === b.fullName,
    ) ?? b;

  // What a queued rerun waits to see move: the branch's commit or run, or any
  // check's run, attempt or outcome.
  const branchSignature = (b: MainBranch) =>
    [b.commit?.sha ?? "", b.runUrl ?? "", runSignature(dialogChecks)].join("|");

  // A pill the pointer rests on or the keyboard reaches reads its dialog's
  // data early (#4192). The key names the row; the newest copy is read when
  // the intent holds.
  const rowOfKey = (key: string) =>
    data?.branches.find((x) => rowKey(x) === key);
  // Nothing is read while the page is paused (#3699).
  const advisoryWarmer = createWarmer({
    enabled: () => !paused,
    start: (key) => {
      const row = rowOfKey(key);
      if (row) warmAdvisories(row);
      return undefined;
    },
  });
  // One hold at a time: the stream takes eight subjects, the page's watched
  // rows and the open dialog use all of them. A row the page watches adds none.
  const warmed = new Map<string, WarmedChecks>();
  const checkWarmer = createWarmer({
    enabled: () => !paused,
    exclusive: true,
    start: (key) => {
      const row = rowOfKey(key);
      if (!row) return undefined;
      const repo = { forge: row.forge, fullName: row.fullName };
      const warm = warmChecks({ kind: "main_branch", ...repo }, checkFeed);
      warmed.set(key, warm);
      return () => {
        warmed.delete(key);
        warm.release();
      };
    },
  });

  // Where focus goes when a refresh takes its row off the screen (#7309).
  const focusNearList = () =>
    document.getElementById(drawnFallback(BRANCH_ROW_CANDIDATES))?.focus();
  // A dialog closed: its opener may have left the list while it was open.
  const leftList = (opener: Element) => {
    if (!opener.isConnected) focusNearList();
  };
  // The details dialog focuses its opener, or a fallback in the same row, as
  // it closes. With the whole row gone neither is there, so look afterwards.
  const afterDetails = () =>
    queueMicrotask(() => {
      // Focus may still be on a control of the closed dialog.
      const at = document.activeElement;
      if (at === document.body || at?.closest("dialog:not([open])"))
        focusNearList();
    });
  // The same for a control in a row that goes while it has focus. Read before
  // the rows are redrawn, looked at once they are.
  $effect.pre(() => {
    void shown.rows;
    const held = document.activeElement;
    if (!held?.closest(".mb-row")) return;
    void tick().then(() => {
      if (!held.isConnected && document.activeElement === document.body)
        focusNearList();
    });
  });

  // A row's security alerts. With no control behind it (a tapped
  // notification), closing puts focus near the list.
  function openAlerts(
    b: MainBranch,
    opener: HTMLElement | null,
    warm?: Promise<AdvisoryRead>,
  ) {
    advisories?.open({
      forge: b.forge,
      fullName: b.fullName,
      branch: b.branch,
      advisories: b.advisories,
      warm,
      secrets: secretsOf(secretAlerts, b.forge, b.fullName),
      reports: reportsOf(vulnerabilityReports, b.forge, b.fullName),
      codeAlerts: codeAlertsOf(codeAlerts, b.forge, b.fullName),
      opener,
      onClose: () => (opener ? leftList(opener) : focusNearList()),
    });
  }

  function openPipeline(
    b: MainBranch,
    opener: HTMLElement | null,
    job?: string,
  ) {
    openRow = b;
    // Any other hold goes before the dialog watches; this row's own hold hands
    // over what it read and goes once the dialog has its watch.
    const key = rowKey(b);
    checkWarmer.releaseExcept(key);
    const warm = warmed.get(key)?.handoff();
    const target: PipelineTarget = {
      ...pipelineTarget({
        forge: b.forge,
        fullName: b.fullName,
        branch: b.branch,
        runUrl: b.runUrl,
      }),
      notice: () =>
        isWaitingForRunner(latest(b), offlineRunners)
          ? noRunnerNotice
          : undefined,
      failureUrl: () => {
        const row = latest(b);
        return row.status === "failed" ? row.runUrl : undefined;
      },
      // Held runs are the ones the checks mark approvable.
      approve: { forge: b.forge, fullName: b.fullName, repoUrl: b.url },
      // A branch has no allowed-actions list: Cancel run is offered for each
      // run the checks name as going.
      cancel: { forge: b.forge, fullName: b.fullName },
      // The header's pill is the row's own, read from the jobs the dialog lists.
      pill: (checks) => {
        const row = latest(b);
        return branchDialogModel(row, checks);
      },
      controls: (failed, checks) => {
        dialogChecks = checks;
        liveChecks = { key: rowKey(b), checks };
        if (!failed || !openRow) return null;
        const wrap = document.createElement("div");
        const note = document.createElement("p");
        note.className = "rerun-redraw-note";
        note.setAttribute("role", "status");
        note.dataset.testid = "rerun-redraw-note-dialog";
        note.hidden = !redrawFailed;
        note.textContent = redrawFailed ? REDRAW_NOTE : "";
        dialogNote = note;
        wrap.append(
          rerun.control(
            openRow,
            () => branchSignature(latest(openRow ?? b)),
            () =>
              forgeLockReason(data?.forges, b.forge, {
                readRow: !b.staleSince,
              }),
          ),
          note,
        );
        return wrap;
      },
      warm,
      job,
      opener,
      onClose: () => {
        if (opener) leftList(opener);
        else focusNearList();
        openRow = null;
        dialogNote = null;
        liveChecks = null;
      },
    };
    return withPipeline(() => {
      pipeline.dialog?.open(target);
      // The dialog watches the row now, so the hold from the hover can go.
      checkWarmer.opened(key);
    });
  }

  // Runs `open` once the dialog is drawn, and says so if it can't be fetched.
  function withPipeline(open: () => void) {
    return pipeline.ready(open).catch((error: unknown) => {
      refreshError = "Couldn't load the checks. Reload the page to try again.";
      // Rethrown for the chunk-reload guard.
      throw error;
    });
  }

  // The checks of a deployment's run, with Run a workflow offered on the
  // repository's default branch.
  function openRunChecks(target: RunTarget) {
    withPipeline(() =>
      pipeline.dialog?.open({
        ...runTarget(target),
        runRef:
          target.repo && branchOf(target.repo.forge, target.repo.fullName),
        paused: () => paused,
      }),
    );
  }
  const branchOf = (forge: string, fullName: string) =>
    data?.branches.find((x) => x.forge === forge && x.fullName === fullName)
      ?.branch ?? "";

  // The same dialog the Releases page uses, here fed a published release or an
  // item a commit subject names: it reads the forge when it opens, not before.
  let detailsDialog = $state<PullRequestDetailsDialog>();
  const domRowKey = (b: MainBranch) => domSafeId(rowKey(b));
  const releaseTriggerId = (b: MainBranch) => `release-trigger-${domRowKey(b)}`;
  const repoLinkId = (b: MainBranch) => `repo-link-${domRowKey(b)}`;

  // No footer and no status of the row's own to draw.
  function bareDialog() {
    detailsDialog?.setChrome({
      status: null,
      feedback: null,
      option: null,
      actions: [],
    });
  }

  function openRelease(b: MainBranch) {
    const release = b.latestRelease;
    const url = release ? httpHref(release.url) : null;
    if (!release || !url) return;
    bareDialog();
    detailsDialog?.open(
      {
        subject: "release",
        forge: b.forge,
        repo: b.fullName,
        tag: release.tag,
        title: release.tag,
        url,
      },
      releaseTriggerId(b),
    );
  }

  // Takes a page of rows, from the stream or from the fallback read.
  // While the page is paused (#3699) a page that arrives is held, the newest
  // one, and drawn on Resume. A refresh the user asked for is drawn at once.
  let paused = $state(false);
  // This page has no poll, so only a stream that is down says updates stopped
  // (#6135).
  const connection = createConnection();
  // A refresh the user asked for is running, or failed (#3699).
  let pauseNote = $state("");
  let refreshing = $state(false);
  let refreshError = $state<string | null>(null);
  let held: MainBranches | null = null;
  // What the health live region says (#5024), from the rows on screen: a page
  // held by Pause is announced when it is drawn.
  let healthNote = $state("");
  let causesSeen: CausesSeen = new Map();
  function apply(next: MainBranches, asked = false) {
    registerForgeCapabilities(next.forges);
    if (paused && !asked) {
      held = next;
      return;
    }
    held = null;
    if (!supersedes(next, data)) return;
    data = next;
    const said = announceCauses(
      causesSeen,
      healthFacts(next.forges, next.generatedAt),
      forgeLabelOf,
    );
    causesSeen = said.seen;
    if (said.text !== null) healthNote = said.text;
    failure = null;
    if (asked) refreshError = null;
    redrawOpenControl();
  }

  // The forge may have gone down, or come back, since the last page; a failed
  // read still moves the clock. A control that can't draw must not fail the
  // page, but a lock left on screen from the last draw should not go
  // unexplained.
  function redrawOpenControl() {
    redrawFailed = redrawGuard.run(() => {
      if (openRow) rerun.redraw(openRow);
    });
  }

  // A refresh that fails keeps the rows already on screen, and says so.
  // With no rows on screen the read-failure alert below already says it.
  function noteLoadFailure(err: unknown, asked: boolean, initial: boolean) {
    if (asked && data && !initial) refreshError = refreshFailureText(err);
    if (initial || !data) {
      failure = dashboardReadFailureMessage(
        err instanceof Error ? err : new Error(String(err)),
        false,
      );
    }
  }

  function refreshFailureText(err: unknown): string {
    return `Could not refresh: ${err instanceof Error ? err.message : String(err)}`;
  }

  // Set by a read that was sent before the flag said done and found nothing.
  let emptyReadBeforeDone = $state(false);

  // The one read of GET /api/v1/main-branches: the first draw, and the fallback
  // when the stream is down. Every update after that comes from the stream.
  async function load(initial = false, asked = false) {
    if (asked) {
      refreshing = true;
      refreshError = null;
    }
    const askedBeforeDone = firstRefresh.done !== true;
    try {
      const res = await fetch("/api/v1/main-branches", {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) throw new BackendStatusError(res.status);
      const list = (await res.json()) as MainBranches;
      apply(list, asked);
      emptyReadBeforeDone = askedBeforeDone && list.branches.length === 0;
    } catch (err) {
      noteLoadFailure(err, asked, initial);
      redrawOpenControl();
    } finally {
      loading = false;
      if (!forcing) refreshing = false;
    }
  }

  // True while the server's refresh cooldown runs, as on the dashboard.
  let cooling = $state(false);
  let coolingTimer: ReturnType<typeof setTimeout> | undefined;

  // Refresh asks the server to read the forge first: the list alone is the
  // snapshot it already holds (#7125).
  // Holds the button through the POST: a background read ending meanwhile
  // must not unlock it.
  let forcing = false;
  async function forceRefresh() {
    forcing = true;
    refreshing = true;
    refreshError = null;
    try {
      const res = await fetch("/api/v1/dashboard/refresh", { method: "POST" });
      if (res.status === 401) return goToSignIn();
      if (!res.ok) throw new BackendStatusError(res.status);
      const wait = Number.parseInt(res.headers.get("Retry-After") ?? "", 10);
      if (wait >= 1) {
        cooling = true;
        clearTimeout(coolingTimer);
        coolingTimer = setTimeout(() => (cooling = false), wait * 1000);
      }
      forcing = false;
      await load(false, true);
      // The scheduled runs are a read of their own.
      scheduledReads += 1;
    } catch (err) {
      forcing = false;
      // With no rows the read-failure alert already says it.
      if (data) {
        refreshError = refreshFailureText(err);
      }
      refreshing = false;
    }
  }

  function togglePause() {
    paused = !paused;
    if (paused) {
      checkWarmer.releaseAll();
      advisoryWarmer.releaseAll();
    }
    pauseNote = paused ? "Live updates paused" : "Live updates resumed";
    if (!paused && held) apply(held);
  }

  function retry() {
    failure = null;
    loading = true;
    load(true);
  }

  // The filter is saved with the other pages' (#1620): the cookie at once for
  // the first paint, the server copy for another browser. The search box is
  // free text, so it takes the debounced path the other pages' title boxes use.
  // A cut-off author name gets its full text on hover. No observer while the
  // page is prerendered, where nothing is measured.
  const titleHover =
    typeof ResizeObserver === "undefined"
      ? { track() {}, recheck() {}, prune() {}, destroy() {} }
      : createTitleHover();
  let page = -1;
  onDestroy(() => {
    titleHover.destroy();
    clearTimeout(coolingTimer);
    checkWarmer.destroy();
    advisoryWarmer.destroy();
    rowWatcher.stop();
    leavePage(page);
    setBranchNavCount(null);
  });
  let saved: SharedFilterState = {
    shared: {},
    pr: {},
    issue: {},
    view: {},
    branches: {},
  };
  // The key is touched before the save, so a server copy still loading does
  // not overwrite it (#1713).
  function save(keys: string[], freeText = false) {
    for (const key of keys) touchKey("branches", key);
    // Another tab may have saved its own filters since this page loaded; the
    // cookie is shared, so start from it and change only this page's group.
    if (document.cookie.includes("forge-board-filters="))
      saved = { ...readCookieState(), branches: {} };
    saved.branches = {
      ...filterToState(filter),
      sort,
      ...scheduleFilterTo(scheduled),
      ...deploymentFilter,
    };
    saveState(saved, freeText ? "title" : undefined);
  }
  // The Scheduled runs tab saves beside the branches' filters.
  let scheduled = $state.raw<ScheduleFilter>(DEFAULT_SCHEDULE_FILTER);
  let scheduledReads = $state(0);
  function setScheduled(next: ScheduleFilter) {
    const before = scheduleFilterTo(scheduled);
    const after = scheduleFilterTo(next);
    const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
    scheduled = next;
    save(changed, changed.join() === "scheduledSearch");
  }

  // The Deployments tab saves there too. Its own code reads the values, so the
  // page only keeps and writes them.
  let deploymentFilter = $state.raw<Record<string, string>>({});
  const deploymentKeys = (group: object | undefined) =>
    Object.fromEntries(
      Object.entries(group ?? {}).filter(
        (entry): entry is [string, string] =>
          entry[0].startsWith("deployment") && typeof entry[1] === "string",
      ),
    );
  function setDeploymentFilter(
    next: Record<string, string>,
    changed: string[],
  ) {
    deploymentFilter = next;
    save(changed, changed.join() === "deploymentSearch");
  }

  // The address picks the tab, so a link can open one. The prerendered page
  // has no address, so it draws Branches.
  const TAB_IDS = ["branches", "scheduled", "deployments"];
  let wanted = $state("branches");
  const readTab = () => {
    const id = window.location.hash.slice(1);
    wanted = TAB_IDS.includes(id) ? id : "branches";
  };
  // Deployments is offered only where a connected forge records them. Until
  // the rows are read, only an address that names it shows it.
  const offersDeployments = $derived(
    data
      ? (data.forges ?? []).some((f) => f.capabilities?.deployments)
      : wanted === "deployments",
  );
  // Each tab counts its own rows, unfiltered, once they are known (#9375).
  // Branches and Deployments come from the snapshot and stream.
  let scheduledRows = $state.raw<ScheduledRow[]>([]);
  const snapshotRead = $derived(
    data !== null && !firstRefreshPending(firstRefresh.done),
  );
  const tabs = $derived([
    {
      id: "branches",
      label: "Branches",
      count: snapshotRead ? branchesTabCount(branchNavCount(counts)) : null,
    },
    {
      id: "scheduled",
      label: "Scheduled runs",
      count: scheduledTabCount(scheduledRows),
    },
    ...(offersDeployments
      ? [
          {
            id: "deployments",
            label: "Deployments",
            count: snapshotRead
              ? deploymentsTabCount(data?.branches ?? [])
              : null,
          },
        ]
      : []),
  ]);
  const tab = $derived(tabs.some((t) => t.id === wanted) ? wanted : "branches");
  // The Deployments tab loads when it is first shown, which keeps it out of the
  // page's first load. No {#await}: it would pull Svelte's await runtime in.
  type Deployments = Awaited<ReturnType<typeof loadDeploymentsPanel>>;
  let DeploymentsPanel = $state.raw<Deployments>();
  let deploymentsUnloaded = $state(false);
  $effect(() => {
    if (tab !== "deployments" || DeploymentsPanel) return;
    deploymentsUnloaded = false;
    loadDeploymentsPanel().then(
      (panel) => {
        DeploymentsPanel = panel;
      },
      () => {
        deploymentsUnloaded = true;
      },
    );
  });
  const TITLES: Record<string, string> = {
    branches: "Main branches",
    scheduled: "Scheduled runs",
    deployments: "Deployments",
  };
  // The app's own links change the address without a hashchange event.
  afterNavigate(readTab);
  onMount(() => {
    readTab();
    window.addEventListener("hashchange", readTab);
    return () => window.removeEventListener("hashchange", readTab);
  });
  // Scheduled runs aren't in the snapshot, so the page reads them for the
  // count while that tab is shut. Open, the tab reads them and hands them
  // over. Declared after readTab's onMount, so an address naming the tab
  // doesn't read twice. Marked as the page's own read, which also keeps the
  // server from asking GitHub for permissions a count doesn't need.
  const scheduledOpen = $derived(tab === "scheduled");
  let askedFor = 0;
  $effect(() => {
    const asked = scheduledReads;
    if (scheduledOpen) return;
    let left = false;
    const read = async () => {
      try {
        const res = await fetch("/api/v1/scheduled-workflows", {
          headers: {
            Accept: "application/json",
            ...BACKGROUND_READ_HEADER,
          },
        });
        if (!res.ok) return;
        const { workflows } = (await res.json()) as ScheduledRead;
        if (!left && Array.isArray(workflows)) scheduledRows = workflows;
      } catch {
        // The counts stay; opening the tab says what went wrong.
      }
    };
    // A pause holds back every read but one a Refresh asks for.
    if (asked !== askedFor || !untrack(() => paused)) read();
    askedFor = asked;
    const stop = pollWhileVisible(() => {
      if (!paused) read();
    });
    return () => {
      left = true;
      stop();
    };
  });
  function selectTab(id: string) {
    if (id === tab) return;
    history.pushState(history.state, "", `#${id}`);
    readTab();
  }
  // A row's marks that open a tab. The pressed control goes with its panel, so
  // focus moves to the tab it opened.
  async function showTab(id: string) {
    selectTab(id);
    await tick();
    document
      .querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.focus();
  }
  function openScheduledOf(b: MainBranch) {
    const { sort } = scheduled;
    setScheduled({ ...DEFAULT_SCHEDULE_FILTER, sort, repo: repoKey(b) });
    showTab("scheduled");
  }
  async function openDeploymentsOf(b: MainBranch) {
    const { narrowedDeployments } =
      await import("#lib/page/deployments-narrow.js");
    const next = narrowedDeployments(deploymentFilter, b);
    setDeploymentFilter(next, Object.keys(next));
    await showTab("deployments");
  }
  function setStatus(status: StatusPill) {
    filter.status = status;
    save(["status"]);
  }
  function setForge(forge: ForgeFilter) {
    filter.forge = forge;
    save(["forge"]);
  }
  function setNeeds(needs: NeedsFilter) {
    filter.needs = needs;
    save(["needs"]);
  }
  function setAdvisories(advisories: AdvisoryFilter) {
    filter.advisories = advisories;
    save(["advisories"]);
  }
  function setRelease(release: ReleaseFilter) {
    filter.release = release;
    save(["release"]);
  }
  function setPackage(type: string) {
    filter.package = type;
    save(["package"]);
  }
  function setCommitted(committed: string) {
    filter.committed = committed;
    save(["committed"]);
  }
  function setSort(event: Event) {
    sort = mainSortFrom((event.currentTarget as HTMLSelectElement).value);
    save(["sort"]);
  }
  let searchBox: HTMLInputElement | undefined = $state();
  let searchClear: HTMLButtonElement | undefined = $state();
  $effect(() => focusTitleSearchOnSlash(document, searchBox ?? null));
  // Clear button and Escape empty the search alone (#4144).
  $effect(() =>
    searchBox && searchClear ? wireClearBox(searchBox, searchClear) : undefined,
  );
  const flashMarks = createMarkFlash();

  // A branch or author name cut short opens where its matches are all past the
  // cut: again after each search, each new read and a change of width.
  function openMarkedCuts(list: HTMLElement) {
    void filter.query;
    void shown.rows;
    let width = list.clientWidth;
    fitMarkedCuts(list);
    const observer = new ResizeObserver(() => {
      if (list.clientWidth === width) return;
      width = list.clientWidth;
      fitMarkedCuts(list);
    });
    observer.observe(list);
    return () => observer.disconnect();
  }

  function setQuery(event: Event) {
    filter.query = (event.currentTarget as HTMLInputElement).value;
    save(["query"], true);
    flashMarks();
  }
  // Where a reset leaves focus (#6126): the pill, or where no pill is drawn (the
  // filters shut, #5896, or the phone's sheet, #6820) the Filters button.
  const drawn = (el: HTMLElement | null) =>
    el && el.getClientRects().length > 0
      ? el
      : document.getElementById("filters-button");
  // The selected pill of a group: All, or the value shown in its place (#8585).
  const selectedPill = (group: string) => () =>
    drawn(
      document.querySelector<HTMLElement>(
        `[aria-labelledby="${group}-label"] .filter-pill[aria-checked="true"]`,
      ),
    );
  const emptyText = $derived(
    emptyView(
      "branches",
      branchCauses(
        filter,
        onlyPolling,
        {
          status: () => setStatus("all"),
          forge: () => setForge("all"),
          needs: () => setNeeds("all"),
          advisories: () => setAdvisories("all"),
          release: () => setRelease("all"),
          package: () => setPackage("all"),
          query: () => {
            filter.query = "";
            save(["query"], true);
          },
          author: () => {
            filter.author = "";
            save(["author"]);
          },
          committed: () => setCommitted(""),
          polling: () => (onlyPolling = false),
        },
        {
          status: selectedPill("mb-status"),
          forge: selectedPill("mb-forge"),
          needs: selectedPill("mb-needs"),
          advisories: selectedPill("mb-advisories"),
          release: selectedPill("mb-release"),
          package: selectedPill("mb-package"),
        },
      ),
    ),
  );
  // Back to the defaults. The button turns itself off once nothing is set, so
  // focus moves to the first pill of the bar rather than falling to the page.
  async function clearFilters() {
    filter = { ...DEFAULT_FILTER };
    onlyPolling = false;
    save([
      "status",
      "forge",
      "needs",
      "advisories",
      "release",
      "package",
      "query",
      "author",
      "committed",
    ]);
    await tick();
    drawn(
      document.querySelector<HTMLElement>(
        '#filter-controls .filter-pill[aria-checked="true"]',
      ),
    )?.focus();
  }

  // On a phone the pills live behind the Filters button, in the same sheet the
  // list pages use (#6820). The sheet is drawn with the bar, so it is wired
  // when the bar appears and let go when the bar does.
  let filterSheet = $state<ReturnType<typeof createFilterSheet>>();
  const wireFilterSheet = () => {
    const sheet = createFilterSheet();
    filterSheet = sheet;
    return () => {
      sheet.destroy();
      filterSheet = undefined;
    };
  };
  $effect(() => {
    // The search box stays in the page, so only the pills count here.
    const inSheet = [
      filter.status,
      filter.forge,
      filter.advisories,
      filter.release,
      filter.package,
      filter.author || "all",
      filter.committed || "all",
      filter.needs,
    ].filter((pick) => pick !== "all").length;
    filterSheet?.render({
      filters: inSheet,
      results: visible.length,
      unfiltered: !isFiltered(filter) && !onlyPolling,
    });
  });

  // The open release pull requests come from the layout's dashboard read, so
  // the Unreleased line costs no request of its own.
  const openPulls = $derived(
    (dashboardRead.data?.pullRequests ?? []) as UnreleasedPull[],
  );

  // The forge redirects an issue address to the pull request that has the
  // number, so one address does for both.
  function itemUrl(b: MainBranch, number: number): string | null {
    const repo = httpHref(b.url);
    return repo ? `${repo.replace(/\/$/, "")}/issues/${number}` : null;
  }

  // A number whose item is closed or merged is struck through (#6151). One
  // request asks for the numbers of the page shown that no earlier request
  // asked for; an answer that does not come leaves them plain.
  let refStates = $state<Record<string, ReferenceStateName>>({});
  const refLedger = createAskLedger();
  const refKey = (b: MainBranch, number: number) =>
    referenceStateKey({
      forge: b.forge,
      repo: b.fullName,
      number,
    } as ReferenceAsk);

  function askStates(asks: ReferenceAsk[]) {
    if (asks.length === 0) return;
    void readReferenceStates(asks).then((got) => {
      refLedger.record(asks, got);
      if (got.size > 0)
        refStates = { ...refStates, ...Object.fromEntries(got) };
    });
  }

  $effect(() => {
    const seen: ReferenceAsk[] = [];
    for (const b of shown.rows) {
      if (!b.commit) continue;
      for (const part of splitRefs(b.commit.subject)) {
        if (!part.number || !itemUrl(b, part.number)) continue;
        seen.push({
          forge: b.forge,
          repo: b.fullName,
          number: part.number,
        } as ReferenceAsk);
      }
    }
    askStates(refLedger.take(seen));
  });

  // A number that got no answer, or `unknown`, is asked once more after two
  // minutes and when the tab becomes visible again (#7664).
  $effect(() => {
    const again = () => askStates(refLedger.retry());
    const onVisible = () => {
      if (document.visibilityState === "visible") again();
    };
    const timer = setTimeout(again, 120_000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  });

  $effect(() => pollWhileVisible(readOfflineRunners));
  // A plain click opens the item here; a modified or middle one is the
  // browser's (#6150). A row redrawn while the dialog is open can lose the
  // number, so focus falls back to the repository link.
  function openItem(
    ref: { forge: string; repo: string; number: number },
    url: string,
    from: string,
    fallback?: string,
  ) {
    const kind = cachedKind(
      detailsCache.get(detailsKey({ ...ref, subject: "issue" })),
    );
    bareDialog();
    detailsDialog?.open(
      {
        ...ref,
        subject: "issue",
        title: referenceTitle(kind, ref.number),
        url,
      },
      from,
      fallback,
    );
  }

  function openReference(event: MouseEvent, b: MainBranch) {
    onReferenceClick(event, (found, from) => {
      openItem(
        { forge: b.forge, repo: found.repo, number: found.number },
        found.url,
        from,
        repoLinkId(b),
      );
      return true;
    });
  }

  // Rows that left the list take their watched names with them.
  $effect(() => {
    void shown.rows;
    tick().then(() => titleHover.prune());
  });

  // Any other link to an item of a listed repository opens here too (#7205).
  onMount(() =>
    catchItemLinks(
      () => branches,
      ({ forge, repo, number, url }: ForgeItem, from) =>
        openItem({ forge, repo, number }, url, from),
    ),
  );

  // The branch's one dated line, worded like a row's Activity cell: the word,
  // the age in a <time>, and a tip with the exact times. A finished run is
  // dated by when it finished; a branch with checks still going, or no run, by
  // its commit. Null where there is no time to show.
  function whenLine(b: MainBranch) {
    const { unfinished, committed, finished } = branchTimes(b);
    const exact = (label: string, iso: string | null) =>
      iso ? [`${label} ${formatTime(iso)}`] : [];
    const tip = [
      ...exact("Committed", committed),
      ...exact("Finished", finished),
    ].join("\n");
    if (unfinished || b.status === "none") {
      const since = ago(committed);
      return since && committed
        ? {
            word: "committed",
            iso: committed,
            age: since,
            tip,
            after: "",
          }
        : null;
    }
    const took = duration(b.durationSeconds);
    return finished && ago(finished)
      ? {
          word: "finished",
          iso: finished,
          age: ago(finished),
          tip,
          after: took ? ` (ran ${took})` : "",
        }
      : null;
  }

  // The dialog a tapped notification asked for (#8043), until its row is drawn.
  // The rows can still be coming while the first refresh runs; after it, a row
  // that isn't there has gone, and nothing pops up later.
  let tapped = $state<TapTarget | null>(null);
  $effect(() => {
    const target = tapped;
    const rows = data?.branches;
    if (!target || !rows) return;
    const row = rows.find(
      (b) => b.forge === target.forge && b.fullName === target.fullName,
    );
    if (!row && (!rows.length || firstRefresh.done === false)) return;
    untrack(() => {
      tapped = null;
      // The notice stays in the address until its dialog is open, so the
      // reload that follows a failed load opens it.
      if (row && target.open !== "alerts") {
        void openPipeline(row, null).then(() => dropFromAddress("open"));
        return;
      }
      dropFromAddress("open");
      if (row) openAlerts(row, null);
    });
  });

  // Read again when the first refresh finishes, instead of showing the empty
  // list (#1729, #8619). A failed read keeps the rows on screen.
  let lastDone: boolean | undefined;
  $effect(() => {
    const done = firstRefresh.done;
    if (firstRefreshCallsForRead(lastDone, done, emptyReadBeforeDone)) {
      emptyReadBeforeDone = false;
      untrack(() => load());
    }
    lastDone = done;
  });

  onMount(() => {
    const moved = movedTapAddress(window.location.search);
    if (moved) {
      window.location.replace(moved);
      return;
    }
    saved = loadState();
    filter = filterFromState(saved.branches);
    sort = mainSortFrom(saved.branches?.sort);
    scheduled = scheduleFilterFrom(saved.branches);
    deploymentFilter = deploymentKeys(saved.branches);
    page = currentPage();
    tapped = parseTapTarget(window.location.search);
    // The cookie painted the page; the server copy is what a second browser
    // sees, and it wins as it does on the other pages (#353).
    loadStateFromServer().then((got) => {
      if (page !== currentPage() || !got) return;
      applyServerState(saved, got);
      filter = filterFromState(saved.branches);
      sort = mainSortFrom(saved.branches?.sort);
      scheduled = scheduleFilterFrom(saved.branches);
      deploymentFilter = deploymentKeys(saved.branches);
      // An edit made while the copy loaded went out on top of the cookie's
      // values; save the merged state so the server keeps the rest too.
      if (hasTouched()) saveState(saved);
    });
    // The layout's dashboard read carries these rows too. Drawn from it, the
    // page has no loading state to show, and its own read only refreshes them:
    // the read is then not the first one, so a failure of it keeps the rows.
    // With no read held (a cold load) the page waits for its own, as before.
    const heldRows = (
      dashboardRead.data as { mainBranches?: MainBranches } | null
    )?.mainBranches;
    if (heldRows) {
      apply(heldRows);
      loading = false;
    }
    load(!heldRows);
    readRowFacts();
    dismissed = dismissedNotices(localStorage);
    void readUnaccepted().then((got) => {
      unaccepted = got;
    });
    // A gap in the stream may have held a change to either.
    const catchUp = () => {
      load();
      readRowFacts();
      void forgeNotices.read();
    };
    const unfollow = followMainBranchPage({
      onPage: (page) => apply(page),
      onDown: catchUp,
      onUp: catchUp,
      onNeedsYou: () => {
        readRowFacts();
        void forgeNotices.read();
      },
      onStream: connection.hooks.streamDown,
    });
    return () => {
      unfollow();
    };
  });
</script>

<svelte:head>
  <title>
    {TITLES[tab]} — Forge Board
  </title>
  <meta
    name="description"
    content="The CI status of every tracked repository's default branch, newest commit first."
  />
  <style>
    .mb-tab {
      padding-top: 16px;
    }
    .mb-wrap {
      max-width: var(--wrap-max);
      margin: 0 auto;
      padding: 24px 0 64px;
    }
    /* The panel the heading sits in until the search and filters draw, then
       the filters' bar takes the heading as its first row. */
    .mb-panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      margin-bottom: 14px;
    }
    .mb-panel .mb-header {
      border-bottom: 0;
    }
    .mb-bar > .mb-header {
      flex: 1 1 calc(100% + 36px);
      margin: -12px -18px 0;
      min-width: 0;
    }
    /* The bar is a column there, so a basis would be a height. */
    @media (width <= 760px), (max-height: 440px) and (orientation: landscape) {
      .mb-bar > .mb-header {
        flex: 0 0 auto;
        margin: -10px -12px 0;
      }
    }
    .mb-bar .filter-controls .label-filter {
      flex: 0 1 180px;
    }
    /* "Narrow to" with nothing to narrow says nothing. */
    .mb-bar
      .filter-controls:not(
        :has(
          > .sheet-field > div:not([hidden]),
          > .sheet-field > select:not([hidden]),
          > select:not([hidden])
        )
      )
      > .bar-label {
      display: none;
    }
    .mb-loading {
      font-size: 0.84375rem;
      color: var(--ink-2);
      margin: 0 0 16px;
    }
    .mb-pagination {
      margin-top: 10px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
    }
    @media (width <= 760px) {
      .mb-pagination .pagination-size select {
        min-height: 44px;
      }
    }
    /* The placeholder rows sit on a card, as on the list pages: the bars are
       the neutral fill, which is the page background itself in the light
       scheme and would not show on it. */
    .mb-wrap .list-region {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
    }
    .mb-list {
      list-style: none;
      margin: 0;
      padding: 0;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .mb-row {
      display: grid;
      /* Each row is its own grid, so the tracks are fixed shares, never the
         content's width: the columns line up from row to row (#8461). The
         repository track is the Pull requests list's. */
      grid-template-columns:
        minmax(0, 280px) minmax(0, 1fr) minmax(0, max(200px, 12.5rem))
        minmax(0, max(170px, 10.625rem));
      grid-template-areas: "repo commit who ci";
      align-items: center;
      gap: 6px 16px;
      padding: 12px 16px;
      background: var(--surface);
      border: 1px solid var(--border);
      /* The rail (StateRail) lies on this edge and paints it (#6930). */
      position: relative;
      border-left: 4px solid transparent;
      border-radius: var(--radius);
      box-shadow: var(--shadow);
    }
    .mb-commit {
      grid-area: commit;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .mb-subject {
      margin: 0;
      font-size: 0.875rem;
      color: var(--ink);
      overflow-wrap: anywhere;
    }
    /* The branch, the hash, what is unreleased and where it is deployed share
       a line, and wrap onto as many as they need. */
    .mb-line {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 4px 16px;
    }
    /* A branch name longer than the row is cut inside it. */
    .mb-meta {
      min-width: 0;
      max-width: 100%;
    }
    .mb-approve {
      margin-left: auto;
      align-self: center;
    }
    .mb-who {
      grid-area: who;
      min-width: 0;
    }
    /* The date may take two lines rather than be cut off. */
    .mb-who .activity-when {
      white-space: normal;
    }
    .mb-who .mb-when {
      display: inline;
    }
    .mb-top {
      grid-area: repo;
      min-width: 0;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .mb-name {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      max-width: 100%;
    }
    /* In its column the name takes a line, and the pills go under it. */
    @media (width > 1103px) {
      .mb-name {
        flex-basis: 100%;
      }
    }
    .mb-forge {
      display: inline-flex;
      align-items: center;
      flex: none;
      color: var(--ink);
    }
    .mb-repo {
      font-weight: 600;
      font-size: 0.9375rem;
      color: var(--ink);
      overflow-wrap: anywhere;
      /* The line is about 19px tall. An invisible ::after reaches the hit
         area to 24px, and to 44px on a phone, with nothing moving. */
      position: relative;
    }
    .mb-repo::after {
      content: "";
      position: absolute;
      inset: -3px 0;
    }
    /* On a phone the CI pill sits 6px above the link, so the rest of the 44px
       goes below, over the meta text. The buttons that can wrap onto the line
       below are positioned too, so they paint over the extension and keep
       their own taps. */
    @media (width <= 760px) {
      .mb-repo::after {
        inset: -6px 0 -20px;
      }
    }
    .mb-advisory {
      position: relative;
    }
    .mb-chip {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 1px 8px;
      font-size: 0.75rem;
      font-weight: 600;
      border-radius: 999px;
      background: var(--neutral-bg);
      color: var(--ink-2);
      white-space: nowrap;
    }
    /* Open dependency advisories: the word carries the severity, the tint
       echoes it. 44px tall on a phone when it is a link. */
    .mb-advisory {
      display: inline-flex;
      align-items: center;
      min-height: 24px;
      box-sizing: border-box;
      padding: 1px 8px;
      font-size: 0.75rem;
      font-weight: 600;
      border-radius: 999px;
      white-space: nowrap;
      background: var(--neutral-bg);
      color: var(--ink-2);
    }
    .mb-advisory[data-tone="critical"],
    .mb-advisory[data-tone="high"] {
      background: var(--critical-bg);
      color: var(--critical);
    }
    .mb-advisory[data-tone="medium"] {
      background: var(--warning-bg);
      color: var(--warning);
    }
    .mb-advisory-cue {
      color: var(--ink-2);
      font-size: 0.75rem;
      padding: 0 4px;
    }
    button.mb-advisory {
      border: 0;
      font-family: inherit;
      cursor: pointer;
    }
    @media (width <= 760px) {
      a.mb-advisory,
      button.mb-advisory {
        min-height: 44px;
      }
    }
    .mb-stale,
    .mb-polling {
      background: var(--warning-bg);
      color: var(--warning);
    }
    .mb-polling {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .mb-polling-link {
      display: inline-flex;
      align-items: center;
      min-height: 28px;
      color: inherit;
      text-decoration: underline;
    }
    .mb-meta,
    .mb-who > .mb-when,
    .mb-waiting,
    .mb-unreleased,
    .mb-deployed,
    .mb-failing,
    .mb-none {
      margin: 0;
      font-size: 0.78125rem;
      color: var(--ink-2);
      overflow-wrap: anywhere;
    }
    /* The label keeps its own column, so a wrapped line lines up beside it. */
    .mb-unreleased {
      display: flex;
      gap: 8px;
    }
    .mb-unreleased-label {
      flex: none;
      font-weight: 600;
    }
    /* A target of 24px without making the line taller (WCAG 2.5.8). */
    .mb-unreleased-release {
      position: relative;
      z-index: 1;
      display: inline-block;
      padding-block: 4px;
      margin-block: -4px;
      color: inherit;
      text-decoration: underline;
    }
    .mb-deployed {
      display: flex;
      gap: 8px;
    }
    .mb-deployed-label {
      flex: none;
      font-weight: 600;
    }
    .mb-deployed-list {
      display: flex;
      flex-wrap: wrap;
      gap: 2px 16px;
    }
    /* A failure is told by its icon and its word, not by the colour alone. */
    .mb-deployed-entry.failed {
      color: var(--critical);
    }
    .mb-deployed-icon {
      vertical-align: -1px;
      margin-inline-end: 4px;
    }
    /* A target of 24px without making the line taller (WCAG 2.5.8). */
    .mb-deployed-run {
      position: relative;
      z-index: 1;
      display: inline-block;
      padding-block: 4px;
      margin-block: -4px;
      margin-inline-start: 6px;
      color: inherit;
      text-decoration: underline;
    }
    /* "and 2 more": a button drawn as the line's link, 24px high like the run
       link above, over the row's stretched link. */
    .mb-deployed-more {
      position: relative;
      z-index: 1;
      padding: 4px 0;
      margin-block: -4px;
      border: 0;
      background: none;
      font: inherit;
      color: var(--accent-text);
      text-decoration: underline;
      cursor: pointer;
    }
    .mb-deployed-more:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }
    /* A public repository's stars and forks, ending the repository's column. */
    .mb-counts {
      white-space: nowrap;
      font-size: 0.78125rem;
      color: var(--ink-2);
      font-variant-numeric: tabular-nums;
    }
    .mb-count + .mb-count {
      margin-left: 8px;
    }
    .mb-count .attr-icon {
      display: inline-block;
      margin-right: 3px;
      vertical-align: -1px;
    }
    @media (width <= 760px) {
      .mb-counts {
        display: none;
      }
    }
    .mb-sha {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-variant-numeric: tabular-nums;
      font-size: 0.75rem;
    }
    /* A commit subject's numbers. Above the repository link's reach, and as
       big as the commit hash beside them. */
    .mb-ref {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      vertical-align: middle;
      box-sizing: border-box;
      min-width: 24px;
      min-height: 24px;
      color: var(--ink);
      text-decoration: underline;
    }
    /* A done item's number: struck through and still underlined, so it reads
       as a link. The word is in its accessible name. */
    .mb-ref.ref-struck {
      text-decoration-line: underline line-through;
    }
    @media (width <= 760px) {
      .mb-ref {
        min-width: 32px;
        min-height: 32px;
      }
      .mb-ref::after {
        content: "";
        position: absolute;
        inset: -6px 0;
      }
    }
    .mb-failing {
      color: var(--critical);
    }
    /* The commit hash and its Copy button reach 44px on a phone. The top line
       is made tall enough that the repository link's own reach, which runs
       down from it, ends above theirs, and the line keeps theirs clear of
       the time below. */
    @media (width <= 760px) {
      .mb-top {
        min-height: 44px;
        align-content: flex-start;
      }
      .mb-meta {
        margin-block: 2px;
      }
      /* A number in the subject reaches 6px below its line and the Copy
         button 7px above the next one, so the two are kept apart. */
      .mb-subject:has(.mb-ref) {
        margin-bottom: 8px;
      }
    }
    .mb-empty {
      padding: 28px 16px;
      text-align: center;
      color: var(--ink-2);
      background: var(--surface);
      border: 1px dashed var(--border-strong);
      border-radius: var(--radius);
    }
    .mb-empty p {
      margin: 0 0 12px;
      /* At 400% text one word is wider than a phone; break it rather than
         let the block scroll sideways (#4638). */
      overflow-wrap: anywhere;
    }
    /* This style block sits in svelte:head, so it is plain CSS: no :global().
       The no-match message is EmptyResults, whose own .no-results padding loads
       later at the same weight, so the two classes together win. */
    .no-results.mb-no-match {
      padding: 28px 16px;
      text-align: center;
      color: var(--ink-2);
      background: var(--surface);
      border: 1px dashed var(--border-strong);
      border-radius: var(--radius);
    }
    .no-results.mb-no-match p {
      margin: 0;
      overflow-wrap: anywhere;
    }
    /* The CI slot (#1563) ends the row; its look comes from CiPill.svelte. */
    .mb-row .ci-slot {
      grid-area: ci;
      justify-self: end;
    }
    /* Narrower than four columns: name and pills, the commit, then who and
       when on one line, with CI on the right. */
    @media (width <= 1103px) {
      .mb-row {
        grid-template-columns: minmax(0, 1fr) auto;
        grid-template-areas:
          "repo ci"
          "commit ci"
          "who ci";
        align-items: start;
      }
      .mb-who .activity {
        flex-direction: row;
        flex-wrap: wrap;
        justify-content: flex-start;
        align-items: center;
        column-gap: 10px;
      }
    }
    /* The pill is the row's one way to the pipeline. It is the same fixed-width
       pill the pull request board draws, so nothing here restyles it. */
    .mb-row .ci-host {
      display: contents;
    }
    /* Right edge on the slot's right edge, as tall as the pills beside it, so
       no state moves the row. */
    .mb-nopipe {
      margin-left: auto;
      min-height: 24px;
      align-items: center;
    }
    /* The 44px phone policy (#1753) runs to 760px, past the 420px layout
       break below, so the pills get their height here. */
    @media (max-width: 420px) {
      .mb-wrap {
        padding-top: 16px;
      }
      .mb-bar {
        flex-direction: column;
        align-items: stretch;
      }
      .mb-search-wrap {
        flex: none;
        width: 100%;
      }
      .mb-search-wrap .mb-search {
        flex: none;
        box-sizing: border-box;
        width: 100%;
        padding-right: 44px;
      }
      /* Beside the name the pill leaves the name too little room and breaks it
         inside a word, so on a phone it sits above. */
      .mb-row {
        grid-template-columns: minmax(0, 1fr);
        grid-template-areas:
          "ci"
          "repo"
          "commit"
          "who";
        padding: 12px;
      }
      .mb-row .ci-slot {
        justify-self: start;
      }
    }
  </style>
</svelte:head>

<div class="mb-wrap">
  <!-- The heading and the live control are the panel's first row (#5896).
       While the search and filters have not drawn yet it is a panel of its own;
       once they have, it is the top of theirs. -->
  {#snippet liveControl()}
    <LiveControl
      forges={healthFacts(data?.forges, data?.generatedAt)}
      shared={dashboardRead.data?.sharedFailure}
      freshness={connection.freshness}
      {paused}
      updatedAt={pending ? null : (data?.generatedAt ?? null)}
      onpause={togglePause}
      onrefresh={forceRefresh}
      {refreshing}
      locked={cooling}
    />
  {/snippet}
  {#snippet header(listed: boolean)}
    <SectionHeader heading="Main branches" class="mb-header">
      {#snippet controls()}
        {#if listed}
          <p class="result-count">
            <strong>{result.number}</strong>{result.rest}
          </p>
        {/if}
        {@render liveControl()}
      {/snippet}
    </SectionHeader>
  {/snippet}
  <!-- Always mounted, so it is empty before it speaks and is announced when
       filled. -->
  <span
    class="sr-only"
    id="list-updates-status"
    role="status"
    aria-live="polite"
  >
    {pauseNote}
  </span>
  <!-- This page draws no forge chips, so this alone says that a forge is slow
       or starting up (WCAG 4.1.3). Always mounted, like the one above. -->
  <span
    class="sr-only"
    id="forge-health-live"
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    {healthNote}
  </span>
  <p
    class="mb-banner"
    role="alert"
    data-testid="refresh-error"
    hidden={!refreshError}
  >
    {refreshError ?? ""}
  </p>
  <!-- Always mounted, so it is empty before it speaks and a screen reader
       announces the change (#1672). -->
  <FirstRefreshStatus {pending} subject="branches" />
  <!-- Always mounted, so it is empty before it speaks and is announced when
       filled. -->
  <p
    class="mb-banner"
    role="status"
    data-testid="rerun-redraw-note"
    hidden={!redrawFailed}
  >
    {redrawFailed ? REDRAW_NOTE : ""}
  </p>
  <Tabs label="Branches" {tabs} selected={tab} onselect={selectTab}>
    {#snippet panel(id)}
      <div class="mb-tab">
        {#if id === "scheduled"}
          <ScheduledRuns
            saved={scheduled}
            onfilter={setScheduled}
            forges={healthFacts(data?.forges, data?.generatedAt)}
            live={liveControl}
            {paused}
            refreshed={scheduledReads}
            onread={(rows) => (scheduledRows = rows)}
            {branchOf}
            onchecks={(target) =>
              withPipeline(() =>
                pipeline.dialog?.open({ ...target, paused: () => paused }),
              )}
          />
        {:else if id === "deployments"}
          {#if DeploymentsPanel}
            <DeploymentsPanel
              commitHash={CommitHash}
              branches={pending || loading || failure
                ? null
                : (data?.branches ?? null)}
              failed={failure !== null}
              onretry={retry}
              saved={deploymentFilter}
              onfilter={setDeploymentFilter}
              forges={healthFacts(data?.forges, data?.generatedAt)}
              forgeKinds={(data?.forges ?? []).map((f) => ({
                forge: f.forge,
                deployments: f.capabilities?.deployments ?? false,
              }))}
              live={liveControl}
              onchecks={openRunChecks}
            />
          {:else}
            <div class="mb-panel">
              <SectionHeader heading="Environments" class="mb-header">
                {#snippet controls()}{@render liveControl()}{/snippet}
              </SectionHeader>
            </div>
            {#if deploymentsUnloaded}
              <!-- A failed import stays failed, so only a reload retries it. -->
              <ReadFailureAlert
                message="Couldn’t load this tab."
                onretry={() => location.reload()}
              />
            {:else}
              <p class="sr-only" role="status">Loading deployments</p>
              <div class="list-region" aria-busy="true"><ListSkeleton /></div>
            {/if}
          {/if}
        {:else}
          {#if !barShown}
            <div class="mb-panel">{@render header(false)}</div>
          {/if}
          {#if pending}
            <div class="list-region" aria-busy="true">
              <ListSkeleton />
            </div>
          {:else if loading}
            <p class="mb-loading" role="status">Loading the main branches…</p>
          {:else if failure}
            <ReadFailureAlert message={failure} onretry={retry} />
          {:else if data}
            {#if startingRows.length > 0}
              <div
                class="mb-banner"
                role="status"
                data-testid="starting-banner"
              >
                <p>{startingRowsBanner(startingRows, data.forges ?? [])}</p>
              </div>
            {/if}
            {#if staleRows.length > 0}
              <div class="mb-banner" role="status" data-testid="stale-banner">
                <p>
                  {staleRows.length === 1
                    ? "1 repository shows"
                    : `${staleRows.length} repositories show`} the last known status
                  because their forge can't be read right now{staleSince
                    ? ` (last read ${formatTime(staleSince)})`
                    : ""}. Those rows are marked stale.
                </p>
              </div>
            {/if}

            {#each permissionNotices as account (`${account.forge}/${account.account}`)}
              <PermissionsNotice
                {account}
                ondismiss={() => dismissPermissions(account)}
              />
            {/each}

            {#each advisoryNotices as notice (notice.forge)}
              <AdvisoriesNotice forge={notice.forge} reason={notice.reason} />
            {/each}

            {#if branchesAwaitingFlag(firstRefresh.settled, counts.total)}
              <p class="mb-loading" data-testid="branches-awaiting-flag">
                Loading the main branches…
              </p>
            {:else if counts.total === 0}
              {#if data?.forges.length === 0}
                <div data-testid="no-repos"><NoForgeConnected /></div>
              {:else}
                <div class="mb-empty" data-testid="no-repos">
                  <p>No repositories are tracked yet.</p>
                </div>
              {/if}
            {:else}
              {#if allGreen}
                <div class="mb-note good" data-testid="all-green">
                  <p>Every default branch is passing.</p>
                </div>
              {/if}

              <PollingOnlyNotice
                id="mb-polling"
                count={pollingCount}
                pressed={onlyPolling}
                onpress={() => (onlyPolling = !onlyPolling)}
              />

              <div class="filter-bar mb-bar folds" {@attach wireFilterSheet}>
                {@render header(true)}
                <!-- The search leads the bar, as on the list pages (#5870). -->
                <div class="filter-bar-top">
                  <span class="filter-group-label bar-label" aria-hidden="true">
                    Search
                  </span>
                  <span class="search-wrap">
                    <input
                      type="search"
                      id="mb-search"
                      class="mb-search col-filter filter-field"
                      aria-label="Search repos, commit messages, authors, jobs"
                      aria-keyshortcuts="/"
                      placeholder="Search repos, commit messages, authors, jobs"
                      value={filter.query}
                      oninput={setQuery}
                      bind:this={searchBox}
                    />
                    <kbd class="search-hint keyboard-only" aria-hidden="true">
                      /
                    </kbd>
                    <button
                      type="button"
                      class="search-clear"
                      aria-label="Clear search"
                      aria-controls="mb-search"
                      bind:this={searchClear}
                    >
                      <svg
                        viewBox="0 0 16 16"
                        width="14"
                        height="14"
                        aria-hidden="true"
                      >
                        <path
                          d="M4 4l8 8M12 4l-8 8"
                          fill="none"
                          stroke="currentColor"
                          stroke-width="1.75"
                          stroke-linecap="round"
                        />
                      </svg>
                    </button>
                  </span>
                  <div class="board-sorting">
                    <SortSelect
                      id="mb-sort-select"
                      noun="branches"
                      options={MAIN_SORT_OPTIONS}
                      value={sort}
                      onchange={setSort}
                    />
                  </div>
                  <SearchActions
                    clear={{
                      disabled: !isFiltered(filter) && !onlyPolling,
                      onclick: clearFilters,
                    }}
                  />
                </div>
                <!-- On a phone these move into the Filters sheet while it is open. -->
                <div class="filter-controls" id="filter-controls">
                  <FilterGroup label="Show" id="mb-needs">
                    <FilterPill
                      hidden={groups.needs.shared !== undefined}
                      pressed={groups.needs.pressed("all")}
                      onclick={() => setNeeds("all")}
                    >
                      All
                    </FilterPill>
                    <FilterPill
                      pressed={groups.needs.pressed("you")}
                      count={chips.needs.you}
                      noMatch={chips.needs.you === 0 &&
                        !groups.needs.pressed("you")}
                      onclick={() => groups.needs.press("you", setNeeds)}
                    >
                      Needs you
                    </FilterPill>
                  </FilterGroup>
                  <StatusPills
                    offered={statusOffered}
                    counts={chips.status}
                    status={filter.status}
                    shared={groups.status.shared}
                    onselect={setStatus}
                  />
                  <FilterGroup
                    label="Forge"
                    id="mb-forge"
                    hidden={configuredForges.length < 2}
                  >
                    <FilterPill
                      hidden={groups.forge.shared !== undefined}
                      pressed={groups.forge.pressed("all")}
                      onclick={() => setForge("all")}
                    >
                      All
                    </FilterPill>
                    {#each configuredForges as forge (forge)}
                      <FilterPill
                        {forge}
                        pressed={groups.forge.pressed(forge)}
                        count={chips.forge[forge]}
                        noMatch={chips.forge[forge] === 0 &&
                          !groups.forge.pressed(forge)}
                        onclick={() => groups.forge.press(forge, setForge)}
                      >
                        {forgeLabelOf(forge)}
                      </FilterPill>
                    {/each}
                  </FilterGroup>
                  <FilterGroup label="Alerts" id="mb-advisories">
                    <FilterPill
                      hidden={groups.advisories.shared !== undefined}
                      pressed={groups.advisories.pressed("all")}
                      onclick={() => setAdvisories("all")}
                    >
                      Any
                    </FilterPill>
                    {#each [["leaked", "Leaked secret"], ["has", "Has alerts"], ["none", "No alerts"]] as const as [key, label] (key)}
                      <FilterPill
                        pressed={groups.advisories.pressed(key)}
                        count={chips.advisories[key]}
                        noMatch={!advisoryOffered.has(key)}
                        onclick={() =>
                          groups.advisories.press(key, setAdvisories)}
                      >
                        {label}
                      </FilterPill>
                    {/each}
                    <FilterPill
                      status="unknown"
                      pressed={groups.advisories.pressed("unknown")}
                      count={chips.advisories.unknown}
                      noMatch={!advisoryOffered.has("unknown")}
                      onclick={() =>
                        groups.advisories.press("unknown", setAdvisories)}
                    >
                      Unknown
                    </FilterPill>
                  </FilterGroup>
                  <FilterGroup label="Release" id="mb-release">
                    <FilterPill
                      hidden={groups.release.shared !== undefined}
                      pressed={groups.release.pressed("all")}
                      onclick={() => setRelease("all")}
                    >
                      Any
                    </FilterPill>
                    <FilterPill
                      pressed={groups.release.pressed("unreleased")}
                      count={chips.release.unreleased}
                      noMatch={chips.release.unreleased === 0 &&
                        filter.release !== "unreleased"}
                      onclick={() =>
                        groups.release.press("unreleased", setRelease)}
                    >
                      Unreleased work
                    </FilterPill>
                    <FilterPill
                      pressed={groups.release.pressed("failed")}
                      count={chips.release.failed}
                      noMatch={chips.release.failed === 0 &&
                        filter.release !== "failed"}
                      onclick={() => groups.release.press("failed", setRelease)}
                    >
                      Failed deployment
                    </FilterPill>
                  </FilterGroup>
                  <!-- Drawn once the packages are read, and then stays put. -->
                  {#if packages}
                    <FilterGroup label="Package" id="mb-package">
                      <FilterPill
                        hidden={groups.package.shared !== undefined}
                        pressed={groups.package.pressed("all")}
                        onclick={() => setPackage("all")}
                      >
                        Any
                      </FilterPill>
                      {#each packageTypes as type (type)}
                        {const count = $derived(chips.package.types[type] ?? 0)}
                        <FilterPill
                          pressed={groups.package.pressed(type)}
                          {count}
                          noMatch={count === 0 && filter.package !== type}
                          onclick={() => groups.package.press(type, setPackage)}
                        >
                          {type}
                        </FilterPill>
                      {/each}
                      <FilterPill
                        pressed={groups.package.pressed("none")}
                        count={chips.package.none}
                        noMatch={chips.package.none === 0 &&
                          filter.package !== "none"}
                        onclick={() => groups.package.press("none", setPackage)}
                      >
                        None
                      </FilterPill>
                    </FilterGroup>
                  {/if}
                  <span class="filter-group-label bar-label" aria-hidden="true">
                    Narrow to
                  </span>
                  <div class="sheet-field">
                    <span class="sheet-field-label" aria-hidden="true">
                      Author
                    </span>
                    <div id="mb-author-filter" {@attach wireAuthors}></div>
                  </div>
                  <DateFilters
                    filters={[["committed", "Committed"]]}
                    value={filter.committed || groups.committed}
                    offered={ages}
                    onchange={setCommitted}
                  />
                </div>
                <span
                  class="sr-only"
                  role="status"
                  aria-live="polite"
                  aria-atomic="true"
                >
                  {resultNote}
                </span>
              </div>
              <FilterSheet />

              <EmptyResults
                class="mb-no-match"
                data-testid="no-match"
                empty={visible.length === 0}
                view={emptyText}
              />
              {#if visible.length > 0}
                <ul
                  class="mb-list"
                  aria-label="Default branches"
                  {@attach openMarkedCuts}
                >
                  {#each shown.rows as b (rowKey(b))}
                    {const adv = $derived(advisoryPill(b.advisories))}
                    {const leaked = $derived(
                      secretsOf(secretAlerts, b.forge, b.fullName),
                    )}
                    {const reported = $derived(
                      reportsOf(vulnerabilityReports, b.forge, b.fullName),
                    )}
                    {const scanned = $derived(
                      codeAlertsOf(codeAlerts, b.forge, b.fullName),
                    )}
                    {const pillText = $derived(
                      alertPillText(
                        {
                          secrets: leaked.length,
                          reports: reported.length,
                          code: scanned.length,
                        },
                        adv?.text,
                      ),
                    )}
                    {const model = $derived(branchRowModel(b))}
                    <li
                      class="mb-row"
                      data-testid="main-branch-row"
                      data-status={b.status}
                    >
                      <div class="ci-slot mb-status" data-status={b.status}>
                        {#if model}
                          <!-- The pull request pages' own pill: a native button that
                       opens the pipeline panel, the visible word leading the
                       name (WCAG 2.5.3). A poll changes only what is in the
                       button, so a click it lands in the middle of still
                       arrives, and focus, hover and the panel's way back to it
                       need no handing over. The warmer goes with the page. -->
                          <span class="ci-host">
                            <CiPill
                              {model}
                              onopen={(button) => openPipeline(b, button)}
                              wire={(el) =>
                                intentOn(el, checkWarmer, () => rowKey(b))}
                            />
                          </span>
                          <CiTally
                            tally={model.tally}
                            onopen={(button) => openPipeline(b, button)}
                          />
                        {:else}
                          <AttrChip
                            name="mb-nopipe"
                            icon="no-pipeline"
                            label={STATUS_LABEL[b.status]}
                          />
                        {/if}
                      </div>
                      <div class="mb-top">
                        <!-- The forge's logo leads the name, as the row's one forge
                    cue, always: rows that lose it when a filter leaves one
                    forge look broken. Its name is the hidden text. A forge
                    with no logo keeps its tag. -->
                        <span class="mb-name">
                          <span
                            class="mb-forge"
                            data-testid="main-branch-forge-mark"
                          >
                            <ForgeMark
                              forge={b.forge}
                              size={18}
                              alone
                              label={forgeLabelOf(b.forge)}
                            >
                              <ForgeBadge forge={b.forge} />
                            </ForgeMark>
                          </span>
                          <a
                            id={repoLinkId(b)}
                            class="mb-repo"
                            href={b.url}
                            title={b.fullName}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="{b.fullName} (opens in a new tab)"
                          >
                            <Marked
                              text={b.fullName}
                              ranges={searchMarks(b.fullName, filter.query)}
                            />
                          </a>
                        </span>
                        <NeedsYouChip
                          tone="red"
                          label={deploymentMarkLabel(b)}
                          leadsTo={`show deployments of ${b.fullName}`}
                          onpress={() => openDeploymentsOf(b)}
                        />
                        {const scheduledRuns = $derived(scheduledMark(b))}
                        <NeedsYouChip
                          tone={scheduledRuns?.tone}
                          label={scheduledRuns?.label ?? null}
                          leadsTo={`show scheduled runs of ${b.fullName}`}
                          onpress={() => openScheduledOf(b)}
                        />
                        <NeedsYouChip label={approvalMarkLabel(b)} />
                        {#if pollingKeys.has(rowKey(b))}<span
                            class="mb-chip mb-polling"
                            data-testid="polling-only-chip"
                          >
                            Polling only<a
                              class="mb-polling-link"
                              href="/settings.html#repositories"
                            >
                              See why in Settings<span class="sr-only">
                                for {b.fullName}
                              </span>
                            </a>
                          </span>{/if}
                        {#if rerunQueued(b)}<span
                            class="mb-chip mb-rerun-queued"
                            data-testid="rerun-queued-chip"
                          >
                            Rerun queued
                          </span>{/if}
                        {#if isStale(b)}<span class="mb-chip mb-stale">
                            stale
                          </span>
                          <InfoButton label="About stale {b.fullName}">
                            {mainBranchClaim(
                              b,
                              b.staleSince
                                ? formatTime(b.staleSince)
                                : undefined,
                            ).reason}
                          </InfoButton>{/if}
                        {#if b.latestRelease && httpHref(b.latestRelease.url)}
                          {const release = $derived(b.latestRelease)}
                          <!-- A native button, as the CI pill is: it opens the
                      release dialog, which carries the link to the forge. -->
                          <RefChip
                            icon="tag"
                            text={release.tag}
                            id={releaseTriggerId(b)}
                            testid="main-branch-release"
                            title={release.tag}
                            haspopup
                            label="Latest release {release.tag}, open details"
                            onclick={() => openRelease(b)}
                          />
                          <PackagePill
                            packages={packagePills(b, packages ?? [])}
                          />
                        {/if}
                        {#if advisoryStateByForge[b.forge] === "partial" && advisoryRowUnreadable(b)}
                          <span
                            class="mb-advisory-cue"
                            data-testid="main-branch-advisories-cue"
                            role="img"
                            aria-label={advisoryRowHint(b)}
                          >
                            <span aria-hidden="true">&#8211;</span>
                          </span>
                          {#if advisoryRowHint(b) !== "Advisories unknown"}
                            <InfoButton
                              label="About unknown advisories for {b.fullName}"
                            >
                              {advisoryRowHint(b)}
                            </InfoButton>
                          {/if}
                        {/if}
                        {#if leaked.length > 0 || reported.length > 0 || scanned.length > 0}
                          <!-- One pill for the row: the leaked secrets first, then the
                      reports, then the advisories. The words carry it, not the
                      colour. -->
                          <button
                            type="button"
                            class="mb-advisory"
                            data-tone={leaked.length > 0 ? "critical" : "high"}
                            data-testid="main-branch-secrets"
                            aria-haspopup="dialog"
                            aria-label="{pillText} (opens the security alerts)"
                            onclick={(e) => openAlerts(b, e.currentTarget)}
                          >
                            {pillText}
                          </button>
                        {:else if adv}
                          <!-- Severity is the word beside the count; the colour
                      only echoes it. -->
                          {#if advisoryPillOpensDialog(b.forge, adv)}
                            <!-- A pill opens the list of the row's advisories here;
                        each advisory there links on to the forge's page for it,
                        or to OSV's. -->
                            <button
                              type="button"
                              class="mb-advisory"
                              data-tone={adv.tone}
                              data-testid="main-branch-advisories"
                              title={adv.hint}
                              {@attach (el) =>
                                intentOn(el, advisoryWarmer, () => rowKey(b))}
                              aria-haspopup="dialog"
                              aria-label="{adv.text} (opens the advisories){adv.hint
                                ? `. ${adv.hint}`
                                : ''}"
                              onclick={(e) => {
                                openAlerts(
                                  b,
                                  e.currentTarget,
                                  advisoriesReadInFlight(b),
                                );
                                advisoryWarmer.opened(rowKey(b));
                              }}
                            >
                              {adv.text}
                            </button>
                          {:else if adv.href}
                            <a
                              class="mb-advisory"
                              data-tone={adv.tone}
                              data-testid="main-branch-advisories"
                              href={adv.href}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label="{adv.text} (opens in a new tab)"
                            >
                              {adv.text}
                            </a>
                          {:else}
                            <span
                              class="mb-advisory"
                              data-tone={adv.tone}
                              title={adv.hint}
                              data-testid="main-branch-advisories"
                            >
                              {adv.text}
                            </span>
                          {/if}
                        {/if}
                        {@render repoFigures(b)}
                      </div>
                      <div class="mb-commit">
                        {#if b.commit}<p class="mb-subject">
                            {@render commitLine(b, b.commit)}
                          </p>{/if}
                        {#if b.status === "none"}
                          <p class="mb-none">
                            No run was found for this branch.
                          </p>
                        {:else}
                          {const holder = $derived(
                            runnerHolding(b, offlineRunners),
                          )}
                          {#if holder}
                            <p class="mb-waiting">
                              {noRunnerNotice} Waiting for {waitedFor(
                                waitingSince(b, holder),
                              )}.
                            </p>
                          {/if}
                        {/if}
                        {#if b.status === "failed" && b.failingJobs.length > 0}
                          <div class="mb-failing">
                            <FailedJobChips
                              jobs={b.failingJobs}
                              marks={(job) => searchMarks(job, filter.query)}
                              onopen={(button, job) =>
                                openPipeline(b, button, job)}
                            />
                          </div>
                        {/if}
                        <div class="mb-line">
                          <p class="mb-meta">
                            {#if b.branch}<RefChip
                                icon="branch"
                                prefix="Branch"
                                text={b.branch}
                                marks={searchMarks(b.branch, filter.query)}
                              />{" "}{/if}
                            {#if b.commit}<span class="mb-sha">
                                <CommitHash
                                  short={b.commit.sha}
                                  full={b.commit.fullSha}
                                  url={b.commit.url}
                                  marks={searchMarks(
                                    b.commit.sha,
                                    filter.query,
                                  )}
                                />
                              </span>{/if}
                          </p>
                          {@render unreleasedNote(b)}
                          {@render deployedNote(b)}
                          {#if b.status === "awaiting_approval" && model}
                            <button
                              type="button"
                              class="row-action mb-approve"
                              aria-haspopup="dialog"
                              aria-label="Approve held runs of {b.fullName}"
                              onclick={(event) =>
                                openPipeline(b, event.currentTarget)}
                            >
                              Approve
                            </button>
                          {/if}
                        </div>
                      </div>
                      <div class="mb-who">{@render whoAndWhen(b)}</div>
                      <StateRail />
                    </li>
                  {/each}
                </ul>
              {/if}
              <!-- A short list needs no pager; a picked size keeps its select, so
        another can be picked (#3400). -->
              {#if shown.pages > 1 || (sizeChosen && visible.length > 0)}
                <div class="pagination mb-pagination">
                  {#if shown.pages > 1}
                    <div class="pagination-pages">
                      <ListPager
                        page={shown.page}
                        pages={shown.pages}
                        onpage={setPage}
                      />
                    </div>
                  {/if}
                  <label class="pagination-size">
                    Per page
                    <select
                      aria-label="Results per page"
                      value={pageSize}
                      onchange={(e) => {
                        pageSize = Number(e.currentTarget.value);
                        sizeChosen = true;
                      }}
                    >
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                  </label>
                </div>
              {/if}
              <span
                class="sr-only"
                id="mb-pagination-live"
                role="status"
                aria-live="polite"
              >
                {pageNote}
              </span>
            {/if}
          {/if}
        {/if}
      </div>
    {/snippet}
  </Tabs>
</div>

<!-- The subject, its numbers linked. No space between the pieces: the
  subject's own are the only ones. -->
<!-- Merged work no release holds yet (#8046). -->
{#snippet unreleasedNote(b: MainBranch)}
  {const unreleased = $derived(unreleasedLine(b, openPulls))}
  {#if unreleased}
    <p class="mb-unreleased">
      <span class="mb-unreleased-label">Unreleased</span>
      <span>
        {unreleased.count}
        <RefChip icon="tag" text={unreleased.tag} />{#if unreleased.oldest}, <ActivityDate
            word="oldest"
            iso={unreleased.oldest.iso}
            age={unreleased.oldest.age}
            tip={`Oldest unreleased commit ${formatTime(unreleased.oldest.iso)}`}
          />{/if}{#if unreleased.release}{" · "}<a
            class="mb-unreleased-release"
            href={unreleased.release.url}
            target="_blank"
            rel="noreferrer"
          >
            release #{unreleased.release.number}
          </a>{/if}
      </span>
    </p>
  {/if}
{/snippet}

<!-- Where the repository is deployed, one entry per environment (#8052). -->
{#snippet deployedNote(b: MainBranch)}
  {const deployed = $derived(deployedLine(b))}
  {#if deployed}
    <p class="mb-deployed">
      <span class="mb-deployed-label">Deployed</span>
      <span class="mb-deployed-list">
        {#each deployed.entries as entry (entry.environment)}
          <span class={["mb-deployed-entry", { failed: entry.failed }]}>
            {#if entry.failed}<svg
                class="mb-deployed-icon"
                viewBox="0 0 16 16"
                width="12"
                height="12"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              >
                <circle cx="8" cy="8" r="6.5" /><path
                  d="M5.5 5.5l5 5m0-5l-5 5"
                />
              </svg>{/if}
            {entry.environment}
            <RefChip
              icon={entry.tagged ? "tag" : undefined}
              text={entry.version}
            />
            {#if entry.failed}failed{/if}
            {#if entry.iso && entry.age}<time datetime={entry.iso}>
                {entry.age}
              </time>{/if}{#if entry.failed && entry.stillOn}, still on
              <RefChip
                icon={entry.stillOnTagged ? "tag" : undefined}
                text={entry.stillOn}
              />{/if}{#if entry.behind}, {entry.behind}{/if}
            {#if entry.url}<a
                class="mb-deployed-run"
                href={entry.url}
                target="_blank"
                rel="noreferrer"
              >
                Open run
              </a>{/if}
          </span>
        {/each}
        {#if deployed.more > 0}<button
            type="button"
            class="mb-deployed-more"
            onclick={() => openDeploymentsOf(b)}
          >
            and {deployed.more} more<span class="sr-only">
              {`, show deployments of ${b.fullName}`}
            </span>
          </button>{/if}
      </span>
    </p>
  {/if}
{/snippet}

<!-- Who made the commit and when (#8461). A row with no commit has nobody to
  name, so it keeps only a finished or unfinished run's own line. -->
{#snippet whoAndWhen(b: MainBranch)}
  {const line = $derived(whenLine(b))}
  {const unfinished = $derived(branchTimes(b).unfinished)}
  {#snippet dated()}<span class="mb-when">
      {#if line}<ActivityDate {...line} />{:else if unfinished}Running{/if}
    </span>{/snippet}
  {#if b.commit}
    <AuthorAndTimes
      item={{
        forge: b.forge,
        author: b.commit.author,
        authorUrl: b.commit.authorUrl,
        authorAvatarUrl: b.commit.authorAvatarUrl,
        createdAt: "",
        updatedAt: "",
      }}
      ago={relativeTime}
      {titleHover}
      line={dated}
      authorMarks={searchMarks(b.commit.author, filter.query)}
    />
  {:else if line || unfinished}
    {@render dated()}
  {/if}
{/snippet}

{#snippet repoFigures(b: MainBranch)}
  {const shown = $derived(repoCounts(b))}
  {#if shown.length > 0}
    <span class="mb-counts">
      {#each shown as count (count.icon)}
        <span class="mb-count">
          <AttrIcon name={count.icon} /><span aria-hidden="true">
            {count.text}
          </span><span class="sr-only">{count.label}</span>
        </span>
      {/each}
    </span>
  {/if}
{/snippet}

{#snippet commitLine(b: MainBranch, commit: NonNullable<MainBranch["commit"]>)}
  {const found = $derived(searchMarks(commit.subject, filter.query))}
  {const parts = $derived(splitRefs(commit.subject))}
  {#each parts as part, i (i)}{const at = $derived(
      parts
        .slice(0, i)
        .map((p) => p.text)
        .join("").length,
    )}{const ranges = $derived(
      sliceMarks(found, at, at + part.text.length),
    )}{const url = $derived(
      part.number ? itemUrl(b, part.number) : null,
    )}{const done = $derived(
      stateWord(part.number ? refStates[refKey(b, part.number)] : undefined),
    )}{#if url}<a
        id="commit-ref-{domRowKey(b)}-{i}"
        class={["mb-ref", { "ref-struck": done }]}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={referenceName(part.text, done, b.fullName)}
        data-ref-repo={b.fullName}
        data-ref-number={part.number}
        data-ref-url={url}
        onclick={(e) => openReference(e, b)}
      >
        <span><Marked text={part.text} {ranges} /></span>
      </a>{:else}<Marked text={part.text} {ranges} />{/if}{/each}
{/snippet}

{#if pipeline.view}
  <pipeline.view bind:this={pipeline.dialog} />
{/if}
<AdvisoriesDialog bind:this={advisories} {unaccepted} />
<PullRequestDetailsDialog
  bind:this={detailsDialog}
  onClosed={afterDetails}
  trackedRepo={(forge, repo) =>
    branches.some(
      (b) =>
        b.forge === forge && b.fullName.toLowerCase() === repo.toLowerCase(),
    )}
/>
