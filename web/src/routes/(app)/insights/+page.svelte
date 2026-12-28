<script lang="ts">
  import type { Schema } from "#lib/data/api.js";
  import { inOwnTask } from "#lib/own-task.js";
  import { wireClearBox } from "#lib/clear-box.js";
  import { createSearchPause } from "#lib/search-pause.js";
  import { chartHover, openShareLabel, shareLabel } from "#lib/chart-hover.js";
  import { onDestroy, onMount, untrack } from "svelte";
  import { afterNavigate } from "$app/navigation";
  import Tabs from "#lib/Tabs.svelte";
  import { dashboardRead } from "#lib/dashboard-read.svelte.js";
  import ReadFailureAlert from "#lib/ReadFailureAlert.svelte";
  import FirstRefreshStatus from "#lib/FirstRefreshStatus.svelte";
  import ListSkeleton from "#lib/ListSkeleton.svelte";
  import ReservedSpace from "#lib/ReservedSpace.svelte";
  import { firstRefresh } from "#lib/first-refresh.svelte.js";
  import {
    FIRST_REFRESH_SHOW_DELAY_MS,
    firstRefreshLoading,
    readPhase,
  } from "#lib/first-refresh.js";
  import * as Filters from "#lib/filters.js";
  import { parsePick } from "#lib/label-filter.js";
  import ForgeMark from "#lib/ForgeMark.svelte";
  import { forgeIds, forgeLabelOf } from "#lib/forges.js";
  import {
    ClearFiltersButton,
    createFilterSheet,
    FilterSheet,
    forgeChoice,
    HeldPicks,
  } from "#lib/features/filters/index.js";
  import FilterGroup from "#lib/FilterGroup.svelte";
  import FilterPill from "#lib/FilterPill.svelte";
  import FilterToggle from "#lib/ui/FilterToggle.svelte";
  import { chartMotion } from "#lib/chart-motion.svelte.js";
  import CountUp from "#lib/CountUp.svelte";
  import {
    ageMotionInput,
    barSize,
    ciMotionInput,
    rankKey,
    rankMotionInput,
  } from "#lib/insights-motion.js";
  import TimeToCloseCard from "#lib/TimeToCloseCard.svelte";
  import BacklogCard from "#lib/BacklogCard.svelte";
  import {
    readClosedIssues,
    readClosedPullRequests,
  } from "#lib/closed-items.js";
  import { closedList } from "#lib/closed-list.svelte.js";
  import { insightsIssueFilters } from "#lib/insights-filters.js";
  import {
    type ClosePeriod,
    DEFAULT_CLOSE_PERIOD,
  } from "#lib/time-to-close.js";
  import ForgeBadge from "#lib/ui/ForgeBadge.svelte";
  import {
    releaseHeldPick as releaseHeldPickWiring,
    setHideDependencyDashboard,
    setSharedControl,
  } from "#lib/filter-wiring.js";
  import { type PickKey, savePick, SharedPicks } from "#lib/shared-picks.js";
  import type { FilterableItem, SharedFilterState } from "#lib/filters.js";
  import type { FilterRow } from "#lib/data/filterable-item.js";
  import AgeChart from "#lib/AgeChart.svelte";
  import {
    bucketAges,
    type ChartScope,
    AGE_BUCKETS,
    CI_STATES,
    ciBarOf,
    type Counted,
    countByCi,
    filteredOutNote,
    INSIGHTS_TABS,
    type InsightsTab,
    insightsTabFromHash,
    linkName,
    type ListPage,
    listHref,
    rankByRepo,
    splitByList,
  } from "#lib/insights.js";
  import {
    budgetLabel,
    budgetNamed,
    type RateLimitBudget,
  } from "#lib/rate-limit.js";
  import RateLimitGauge from "#lib/RateLimitGauge.svelte";
  import ActionsAllowanceCard from "#lib/ActionsAllowanceCard.svelte";
  import { goToSignIn } from "#lib/data/sign-in.js";

  // A forge may track REST and GraphQL as two independent budgets (#361). The
  // page draws one block for each, in this order, from the forge's list.
  const BUDGET_NAMES: RateLimitBudget["name"][] = ["graphql", "rest"];
  type Forge = Schema<"ForgeHealth">;

  // The tab is the address's hash, so a link, a reload and Back all land on it
  // (#8502). The prerendered page has no address, so it draws Issues.
  let tab = $state<InsightsTab>("issues");
  const readTab = () => (tab = insightsTabFromHash(window.location.hash));
  // The app's own links change the address without a hashchange event.
  afterNavigate(readTab);
  onMount(() => {
    readTab();
    window.addEventListener("hashchange", readTab);
    return () => window.removeEventListener("hashchange", readTab);
  });
  function selectTab(id: string) {
    if (id === tab) return;
    history.pushState(history.state, "", `#${id}`);
    readTab();
  }

  // ---- shared filter state — the same cookie/object the dashboard reads
  // and writes (via the shared #lib/filters module), not a separate
  // preference store: filtering to a repo here or on the main dashboard
  // is one choice, not two independent ones. Only sharedState.shared
  // (forge/repo/label/author/title) and
  // sharedState.issue.hideDependencyDashboard apply here — created,
  // updated, and CI status are masked out below since each already has
  // its own chart on this page, and group-by never applied to Insights
  // at all (it's a row-layout choice with no equivalent for a chart).
  let sharedState = $state<SharedFilterState>({
    shared: {},
    pr: {},
    issue: { hideDependencyDashboard: "1" },
    view: {},
  });

  // Never lets created/updated leak into a chart just because the main
  // dashboard's own board has a value stored for them — see design.md's
  // "Insights keeps masking fields it doesn't display" decision.
  // The issue board's own rules, minus the Issues-page-only title pattern and
  // references pick, so the charts count what this page says they do.
  function issueFilters(): Record<string, string> {
    return insightsIssueFilters(sharedState.issue);
  }

  // The title the charts are filtered by. sharedState holds it as typed, for
  // the saved copy and Clear filters; the charts follow after a pause (#8710).
  let appliedTitle = $state("");
  const applyTitle = () => {
    appliedTitle = sharedState.shared.title ?? "";
  };
  // As text, so a letter in the title box, which changes nothing here, redraws
  // nothing.
  const otherPicks = $derived(
    JSON.stringify({ ...sharedState.shared, title: "" }),
  );

  function chartFilters(): Record<string, string> {
    // Insights has no Milestone control, so a pick saved on Issues is not applied.
    return {
      ...JSON.parse(otherPicks),
      title: appliedTitle,
      created: "",
      updated: "",
      milestone: "",
    };
  }

  // Ticks so a gauge turns to "resets within a minute", and past exceeded,
  // without a new snapshot.
  let now = $state(Date.now());
  onMount(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, 1000);
    return () => clearInterval(timer);
  });

  // Replaced whole, never changed in place. Raw, or every field a filter reads
  // of every row goes through a proxy (#8710).
  let lastSnapshot = $state.raw<{
    pullRequests: FilterableItem[];
    issues: FilterableItem[];
    forges: Forge[];
  }>({ pullRequests: [], issues: [], forges: [] });

  // Which budgets each forge reports: the rows of the rate limits chart.
  const limitRows = $derived(
    lastSnapshot.forges
      .map(
        (f) =>
          `${f.forge}:${BUDGET_NAMES.filter((n) => budgetNamed(f, n)).join()}`,
      )
      .join(" "),
  );

  // Until the first read has an answer worth drawing, no chart may say "No
  // open ..." and the counter may not say zero (#3367). The skeleton and the
  // status line follow the Pull requests pattern, including its show delay, so
  // a warm load draws neither.
  const awaiting = $derived(
    readPhase(dashboardRead, firstRefresh.done) === "pending",
  );
  const showSkeleton = $derived(awaiting && firstRefreshLoading(firstRefresh));
  // A failed read with nothing to draw: the chart cards say so instead of
  // claiming a real zero (#3361).
  const readFailedEmpty = $derived(
    dashboardRead.lastError !== null && !dashboardRead.data,
  );

  // The filters are put together once a pass, not once a row (#8710).
  function matching<T extends FilterRow>(
    items: T[],
    kind: "issues" | "pulls",
  ): T[] {
    const pulls = kind === "pulls";
    const shared = chartFilters();
    const extra = pulls ? undefined : issueFilters();
    return items.filter((item) =>
      Filters.matchesFilters(item, pulls, shared, extra),
    );
  }
  const prItems = $derived(matching(lastSnapshot.pullRequests, "pulls"));
  const issueItems = $derived(matching(lastSnapshot.issues, "issues"));

  // Whether the filters or the forges left a chart empty (#6202). The
  // Dependency Dashboard checkbox is not counted: it is a standing choice.
  const hasIssues = $derived(
    lastSnapshot.issues.some((item) =>
      Filters.matchesFilters(item, false, {}, issueFilters()),
    ),
  );
  // Only the open tab's own kind is named.
  const none = { total: 0, shown: 0 };
  const filteredNote = $derived(
    tab === "api-limits"
      ? ""
      : filteredOutNote(
          tab === "pull-requests"
            ? { total: lastSnapshot.pullRequests.length, shown: prItems.length }
            : none,
          tab === "issues"
            ? { total: hasIssues ? 1 : 0, shown: issueItems.length }
            : none,
        ),
  );
  const noPulls = $derived(
    lastSnapshot.pullRequests.length > 0
      ? "No pull requests match your filters."
      : "No open pull requests.",
  );
  const noIssues = $derived(
    hasIssues ? "No issues match your filters." : "No open issues.",
  );

  // Only what scopes these charts: the list pages' own filters stay.
  function clearFilters() {
    for (const key of ["forge", "repo", "title", "author", "label", "from"])
      setSharedControl(sharedState, key, "");
    heldRoom = [];
    if (titleBox) titleBox.value = "";
    applyTitle();
    updateSharedFilterOptions();
    Filters.saveState(sharedState);
    // The button goes with the note, so focus moves to what it cleared, or on
    // a phone, where that is folded away, to the button that opens it.
    if (phoneQuery().matches) filtersButton?.focus();
    else filterBarEl?.focus();
  }

  // On a phone the controls live behind a Filters button and move into the
  // shared Filters sheet while it is open, as on the list pages (#6213, #8339).
  const PHONE =
    "(width <= 760px), (max-height: 440px) and (orientation: landscape)";
  // A function, since there is no window while the page is prerendered.
  const phoneQuery = () => window.matchMedia(PHONE);
  let forgePick = $state("");
  let filtersButton: HTMLButtonElement | undefined = $state();
  let sheet: ReturnType<typeof createFilterSheet> | undefined = $state();

  onMount(() => {
    const made = createFilterSheet();
    sheet = made;
    return () => {
      made.destroy();
      sheet = undefined;
    };
  });

  // How many picks scope the charts, as the Filters button says.
  const filterCount = $derived(
    (forgePick ? 1 : 0) +
      parsePick(sharedState.shared.repo).length +
      parsePick(sharedState.shared.author).length +
      parsePick(sharedState.shared.label).length +
      (sharedState.shared.title ? 1 : 0) +
      (sharedState.shared.from ? 1 : 0),
  );
  $effect(() => {
    sheet?.render({
      filters: filterCount,
      results: tab === "pull-requests" ? prItems.length : issueItems.length,
      unfiltered: filterCount === 0,
    });
  });

  const ciCounts = $derived(countByCi(prItems));

  const prRepoRanking = $derived.by(() => rankByRepo(prItems));
  const issueRepoRanking = $derived.by(() => rankByRepo(issueItems));
  const LIST_LABELS: Record<ListPage, string> = {
    "pull-requests": "Pull requests",
    bots: "Bots",
    releases: "Releases",
  };
  function pullsIn(repo: { forge: string; repo: string }) {
    const key = Filters.repoKey(repo.forge, repo.repo);
    return prItems.filter(
      (item) => Filters.repoKey(item.forge, item.repo) === key,
    );
  }
  const prAgeHistogram = $derived.by(() => bucketAges(prItems));
  const issueAgeHistogram = $derived.by(() => bucketAges(issueItems));

  // Time to close (#7420) and Time to merge (#8504): the closed issues and
  // pull requests the server keeps, which the page's filters narrow by each
  // one's own fields like the open ones.
  const answered = () =>
    dashboardRead.state === "pending"
      ? undefined
      : (dashboardRead.data?.generatedAt ?? null);
  const signedOut = () => void goToSignIn();
  // Not before the saved filters are loaded, so a saved title term asks for
  // the titles at once.
  let filtersLoaded = $state(false);
  const readAfter = () => (filtersLoaded ? answered() : undefined);
  // A title search is the only thing here that reads a closed one's title.
  const titlesWanted = () => sharedState.shared.title ?? "";
  const closedIssues = closedList(
    readClosedIssues,
    readAfter,
    signedOut,
    titlesWanted,
  );
  const closedPulls = closedList(
    readClosedPullRequests,
    readAfter,
    signedOut,
    titlesWanted,
  );
  // A list without the titles a search needs isn't ready: its cards would draw
  // figures that ignore the term (#8702).
  function closedState({ current }: typeof closedIssues) {
    const { state, titled, titlesFailed } = current;
    // The charts wait for titles only once they filter by the term, after the
    // typing pause; the fetch above starts on the first letter.
    if (state !== "ready" || titled || !appliedTitle) return state;
    return titlesFailed ? "failed" : "loading";
  }
  const issuesState = $derived(closedState(closedIssues));
  const pullsState = $derived(closedState(closedPulls));
  // One period for all four cards, so a pick on any of them moves the rest.
  let closePeriod = $state<ClosePeriod>(DEFAULT_CLOSE_PERIOD);
  // What the open tab's Backlog and time cards wait on.
  const closedKindState = $derived(
    tab === "pull-requests" ? pullsState : issuesState,
  );
  // The dashboard's status line is done by the time this read runs, so it says
  // its own, and only for a wait long enough to notice (#8453).
  let closedWaited = $state(false);
  $effect(() => {
    closedWaited = false;
    if (awaiting || closedKindState !== "loading") return;
    const timer = setTimeout(
      () => (closedWaited = true),
      FIRST_REFRESH_SHOW_DELAY_MS,
    );
    return () => clearTimeout(timer);
  });
  const closedIssueItems = $derived(
    matching(closedIssues.current.items, "issues"),
  );
  const closedPullItems = $derived(
    matching(closedPulls.current.items, "pulls"),
  );
  // The forge every item on the open tab is on, which the Forge group shows in
  // place of All.
  const forgeGroup = $derived(
    forgeChoice(
      forgePick,
      tab === "pull-requests"
        ? [...prItems, ...closedPullItems]
        : [...issueItems, ...closedIssueItems],
    ),
  );
  // Each Forge pill counts the shown tab's open items on it, with every filter
  // but the Forge pick applied. Undefined until there is a read to count.
  const forgeCounts = $derived.by(() => {
    if (awaiting || readFailedEmpty) return undefined;
    const pulls = tab === "pull-requests";
    const counts: Record<string, number> = {};
    for (const { forge } of Filters.optionPool(
      pulls ? lastSnapshot.pullRequests : lastSnapshot.issues,
      pulls,
      chartFilters(),
      "forge",
      pulls ? undefined : issueFilters(),
    ))
      counts[forge] = (counts[forge] ?? 0) + 1;
    return counts;
  });
  // A card's state: the dashboard read's while that has nothing, then its own.
  const cardRead = (own: "loading" | "ready" | "failed") =>
    readFailedEmpty ? "failed" : awaiting ? "loading" : own;

  // What the charts can show, for the filters' own choices (#1427): the pull
  // requests and issues that every other shared filter lets through, and the
  // issues without the Dependency Dashboard while it is hidden.
  // The repo, author and label choices are those of the shown tab's cards
  // (#8418): its open items, and the closed ones its Backlog and time cards
  // count.
  function poolOf(
    items: FilterRow[],
    excludeKey: Filters.PoolKey,
    kind: "issues" | "pulls",
  ): FilterRow[] {
    const pulls = kind === "pulls";
    return Filters.optionPool(
      items,
      pulls,
      chartFilters(),
      excludeKey,
      pulls ? undefined : issueFilters(),
    );
  }
  const openOf = (kind: "issues" | "pulls") =>
    kind === "pulls" ? lastSnapshot.pullRequests : lastSnapshot.issues;
  const optionPool = (excludeKey: Filters.PoolKey, kind: "issues" | "pulls") =>
    poolOf(
      [
        ...openOf(kind),
        ...(kind === "pulls" ? closedPulls : closedIssues).current.items,
      ],
      excludeKey,
      kind,
    );
  // Limits has no bar, so it reads as Issues.
  const shownKind = () => (tab === "pull-requests" ? "pulls" : "issues");

  let repoHost: HTMLDivElement | undefined = $state();
  let authorHost: HTMLDivElement | undefined = $state();
  // Each repo's own logo, by forge and name, from the snapshot's repo list.
  let repoLogos = new Map<string, string>();
  let labelHost: HTMLDivElement | undefined = $state();
  const picks = new SharedPicks((key) => repoLogos.get(key));
  let sharedTitleDatalist: HTMLDataListElement | undefined = $state();
  let titleBox: HTMLInputElement | undefined = $state();
  let titleClear: HTMLButtonElement | undefined = $state();
  // Clear button and Escape empty the title box alone (#4144).
  $effect(() =>
    titleBox && titleClear ? wireClearBox(titleBox, titleClear) : undefined,
  );
  let filterBarEl: HTMLDivElement | undefined = $state();
  // Saved picks this page does not offer, said out loud with a way to drop
  // each (#1620).
  let heldList: Filters.HeldPick[] = $state([]);
  let heldRoom = $state.raw<Filters.HeldPick[]>([]);
  // The filtered note sits on the room while no line fills it, not under it.
  const noteOnRoom = $derived(heldRoom.length > 0 && heldList.length === 0);

  // The forge buttons: every forge the API has reported, so a new one needs no
  // edit here. Reading the answer makes the list follow the registry (#3976).
  const forgeList = $derived.by(() => {
    void dashboardRead.data;
    return forgeIds().map((id) => ({ id, label: forgeLabelOf(id) }));
  });

  function pickForge(value: string) {
    setSharedControl(sharedState, "forge", value);
    updateSharedFilterOptions();
    Filters.saveState(sharedState, "forge");
  }

  function giveRoomBack(key: string) {
    heldRoom = heldRoom.filter((pick) => pick.key !== key);
  }

  // What is saved for a control, whether it is picked here or held.
  const savedPick = (key: string) =>
    sharedState.shared[key] ||
    Filters.heldPicks().find((p) => p.group === "shared" && p.key === key)
      ?.text;

  // The server's copy can clear or replace a pick (another device), and its
  // room goes with it. A pick still unread takes new room on the next refresh.
  function applyServerCopy(got: Partial<Filters.SharedFilterState>) {
    const before = heldRoom.map(({ key }) => [key, savedPick(key)] as const);
    Filters.applyServerState(sharedState, got);
    for (const [key, saved] of before)
      if (savedPick(key) !== saved) giveRoomBack(key);
  }

  function releaseHeldPick(pick: Filters.HeldPick) {
    giveRoomBack(pick.key);
    heldList = releaseHeldPickWiring(sharedState, pick);
  }

  // skipTitleSuggestions: set while someone types in the title box, so the
  // suggestion list isn't rebuilt under them (#1427).
  // holdPicks: the page is reconciling its saved picks with what it offers (the
  // first snapshot, the server's copy), so one it does not offer is cleared
  // here only and stays in the saved copy for the page that does (#1620).
  function updateSharedFilterOptions(
    skipTitleSuggestions = false,
    holdPicks = !picksReconciled,
  ) {
    // A pick may name a closed item only, so none is set aside until both
    // closed reads have answered.
    const settled =
      closedState(closedIssues) !== "loading" &&
      closedState(closedPulls) !== "loading";
    // The controls ask for the same pool several times over, each a pass over
    // every closed item (#8701). Keyed by the filters it is narrowed by, so
    // that a pick set aside on the way gets a new one.
    const made = new Map<string, FilterRow[]>();
    const pooled = (key: Filters.PoolKey, kind: "issues" | "pulls") => {
      const id = JSON.stringify([kind, { ...chartFilters(), [key]: "" }]);
      const pool = made.get(id) ?? optionPool(key, kind);
      made.set(id, pool);
      return pool;
    };
    const stalePicks = picks.refresh(
      sharedState,
      (key) => pooled(key, shownKind()),
      holdPicks,
      false,
      {
        pools: (key) => [...pooled(key, "issues"), ...pooled(key, "pulls")],
        settled,
      },
    );
    if (settled) picksReconciled = true;
    // The line for a pick nothing open offers can only be said once the closed
    // items are read. Its room is taken now and never given back on its own,
    // so the cards stay put whichever way the read answers (#9019).
    else if (!awaiting) {
      const taken = new Set(heldRoom.map((pick) => pick.key));
      const more = picks.unsettled.filter((pick) => !taken.has(pick.key));
      if (more.length) heldRoom = [...heldRoom, ...more];
    }
    // Open titles only: an option for each closed one froze the page (#8701).
    // The box still filters by a closed title typed into it.
    if (!skipTitleSuggestions)
      Filters.populateDatalist(
        sharedTitleDatalist ?? null,
        Filters.distinctValues(
          (item) => item.title,
          poolOf(openOf(shownKind()), "", shownKind()),
        ),
      );
    // A forge pick the repo filter rules out is dropped, so it can't stay
    // active out of sight (#4273).
    const forgeScope = [
      ...Filters.forgeScope(
        lastSnapshot.pullRequests,
        false,
        sharedState.shared,
        undefined,
      ),
      ...Filters.forgeScope(
        lastSnapshot.issues,
        false,
        sharedState.shared,
        issueFilters(),
      ),
    ];
    const staleForge = Filters.staleForgePick(
      forgeScope,
      sharedState.shared.forge ?? "",
      sharedState.shared.repo,
    );
    if (staleForge) {
      sharedState.shared.forge = "";
      syncSharedControlsToState();
    }
    // A forge pick no pill offers reads as All (#4171).
    forgePick = Filters.effectiveForge(sharedState.shared.forge);
    if (!holdPicks && (stalePicks || staleForge))
      Filters.saveState(sharedState);
    heldList = Filters.heldPicks();
  }

  function syncSharedControlsToState() {
    forgePick = Filters.effectiveForge(sharedState.shared.forge);
    if (!filterBarEl) return;
    filterBarEl
      .querySelectorAll<HTMLInputElement | HTMLSelectElement>(".col-filter")
      .forEach((c) => {
        const col = (c as HTMLElement).dataset.col ?? "";
        const value = sharedState.shared[col];
        if (!value) return;
        if (c instanceof HTMLSelectElement) {
          const option = Array.from(c.options).find(
            (o) => o.value.toLowerCase() === value,
          );
          if (option) c.value = option.value;
        } else if (c.value.trim().toLowerCase() !== value) {
          // Only where it says something else: rewriting what is being typed
          // would drop a trailing space.
          c.value = value;
        }
      });
  }

  let sharedControlsRestored = false;
  // Whether the saved picks have been held against everything the page draws.
  let picksReconciled = false;

  // Another tab, or a closed read that answered, changes what is on offer.
  // The choices follow in a task of their own, after the cards (#8702).
  $effect(() => {
    void tab;
    void closedIssues.current;
    void closedPulls.current;
    return inOwnTask(() => {
      if (sharedControlsRestored) updateSharedFilterOptions();
    });
  });

  function applyPicks(key: PickKey, next: string[]) {
    giveRoomBack(key);
    savePick(sharedState, key, next);
    updateSharedFilterOptions();
    Filters.saveState(sharedState);
  }

  // The title box filters after a pause in typing (#8710).
  let titlePause: ReturnType<typeof createSearchPause> | undefined;
  let callOffChoices: (() => void) | undefined;

  function wireFilterBar() {
    picks.mount(
      { label: labelHost, repo: repoHost, author: authorHost },
      applyPicks,
    );
    filterBarEl
      ?.querySelectorAll<HTMLInputElement | HTMLSelectElement>(".col-filter")
      .forEach((c) => {
        const apply = () => {
          const col = (c as HTMLElement).dataset.col ?? "";
          const value = c.value.trim().toLowerCase();
          setSharedControl(sharedState, col, value);
          // Each pick narrows what the others can offer (#1427).
          if (
            col === "forge" ||
            col === "repo" ||
            col === "author" ||
            col === "label"
          )
            updateSharedFilterOptions();
          Filters.saveState(sharedState, col);
        };
        if ((c as HTMLElement).dataset.col === "title") {
          const pause = createSearchPause(() => {
            applyTitle();
            // The choices follow the cards in a task of their own (#8710),
            // without the suggestions, which would be rebuilt under the typist.
            callOffChoices?.();
            callOffChoices = inOwnTask(() => updateSharedFilterOptions(true));
          });
          titlePause = pause;
          c.addEventListener("input", () => {
            const value = c.value.trim().toLowerCase();
            setSharedControl(sharedState, "title", value);
            // saveState debounces the server's copy of the title itself.
            Filters.saveState(sharedState, "title");
            pause.typed(value);
          });
          c.addEventListener("change", pause.flush);
          return;
        }
        c.addEventListener("input", apply);
        c.addEventListener("change", apply);
      });
  }

  // Matches sharedState's own initial default above — resynced from the
  // real cookie/server value in onMount.
  let hideDependencyDashboard = $state(true);

  // What each count's link takes with it to the list (#6197).
  const scope = $derived<ChartScope>({
    forge: forgePick,
    repo: parsePick(sharedState.shared.repo),
    author: parsePick(sharedState.shared.author),
    label: parsePick(sharedState.shared.label),
    title: appliedTitle,
    from: sharedState.shared.from ?? "",
    showDependencyDashboard: !hideDependencyDashboard,
  });

  // What was asked for. A new answer under the same key is a live update, a
  // changed key a change the person made (#7423).
  const view = $derived(JSON.stringify(scope));
  const ciMotion = chartMotion(() => ({
    view,
    ...ciMotionInput(ciCounts, prItems.length),
  }));
  const prAgeMotion = chartMotion(() => ({
    view,
    ...ageMotionInput(prAgeHistogram),
  }));
  const issueAgeMotion = chartMotion(() => ({
    view,
    ...ageMotionInput(issueAgeHistogram),
  }));
  const prRankMotion = chartMotion(() => ({
    view,
    ...rankMotionInput(prRepoRanking),
  }));
  const issueRankMotion = chartMotion(() => ({
    view,
    ...rankMotionInput(issueRepoRanking),
  }));

  // The Issues settings (#1630). The server leaves the issues they match out
  // of the snapshot, so this page only stops drawing the checkbox the setting
  // replaces (the page's own saved value stays and comes back). Hidden until
  // known, so the checkbox never flashes in.
  let issueSettingsKnown = $state(false);
  let settingsHideDependencyDashboard = $state(false);

  function toggleHideDependencyDashboard() {
    setHideDependencyDashboard(sharedState, hideDependencyDashboard);
    Filters.saveState(sharedState);
    // What the Dependency Dashboard hides is not worth choosing from (#1427).
    updateSharedFilterOptions();
  }

  let page = -1;
  onDestroy(() => {
    titlePause?.flush();
    callOffChoices?.();
    Filters.leavePage(page);
    picks.destroy();
  });

  onMount(() => {
    sharedState = Filters.loadState();
    applyTitle();
    Filters.releaseAllHeld();
    hideDependencyDashboard = sharedState.issue.hideDependencyDashboard === "1";
    filtersLoaded = true;
    wireFilterBar();

    // #353: cross-device reconciliation. Insights and the main dashboard
    // share the one saved filter state, so this page has to pull it too
    // rather than only ever seeing whatever the cookie already has.
    page = Filters.currentPage();
    Filters.loadStateFromServer().then((got) => {
      if (page !== Filters.currentPage()) return;
      if (got) applyServerCopy(got);
      applyTitle();
      if (got && Filters.hasTouched()) Filters.saveState(sharedState);
      hideDependencyDashboard =
        sharedState.issue.hideDependencyDashboard === "1";
      if (sharedControlsRestored) {
        updateSharedFilterOptions(false, true);
        syncSharedControlsToState();
      }
    });
  });

  // The layout makes the one /api/v1/dashboard read; this page follows its
  // answers until one is done (#1801). A failed read shows ReadFailureAlert,
  // so an empty page is not read as a real zero (#3212).
  $effect(() => {
    const { state, data, status } = dashboardRead;
    if (state === "pending") return;
    untrack(() => {
      if (state === "failed") {
        if (status === 401) goToSignIn();
        return;
      }
      if (!data) return;
      settingsHideDependencyDashboard = data.hideDependencyDashboard === true;
      issueSettingsKnown = true;
      lastSnapshot = {
        pullRequests: (data.pullRequests as FilterableItem[]) || [],
        issues: (data.issues as FilterableItem[]) || [],
        forges: (data.forges as Forge[]) || [],
      };
      repoLogos = new Map(
        (
          (data.repos as Pick<
            Schema<"RepoStatus">,
            "forge" | "fullName" | "logoUrl"
          >[]) || []
        )
          .filter((r) => r.logoUrl)
          .map((r) => [
            Filters.repoKey(r.forge, r.fullName),
            r.logoUrl as string,
          ]),
      );
      updateSharedFilterOptions();
      if (!sharedControlsRestored) {
        sharedControlsRestored = true;
        syncSharedControlsToState();
      }
    });
  });
</script>

{#snippet countLink(
  page: ListPage | "issues",
  count: number,
  counted: Counted,
  step?: string,
)}
  <a
    class="count-link"
    href={listHref(page, scope, counted)}
    aria-label={linkName(count, page, counted)}
    title={linkName(count, page, counted)}
  >
    <CountUp value={count} {step} />
  </a>
{/snippet}

<!-- A count of pull requests spanning several list pages links to each. -->
{#snippet splitLinks(parts: ReturnType<typeof splitByList>, counted: Counted)}
  {#if parts.length > 1}
    <div class="count-split">
      {#each parts as part (part.list)}
        <span>
          <span aria-hidden="true">{LIST_LABELS[part.list]}</span>
          {@render countLink(part.list, part.count, counted)}
        </span>
      {/each}
    </div>
  {/if}
{/snippet}

<!-- The shape of a bar chart, to hold its place (#8453). -->
{#snippet barsGhost(
  rows: readonly { key: string; label: string }[],
  kind: "ci" | "age",
)}
  <div class={`${kind}-bars`} data-chart>
    {#each rows as row (row.key)}
      <div class={`${kind}-bar-row`} data-chart-row>
        <span class={`${kind}-bar-label`}>{row.label}</span>
        <div class={`${kind}-bar-track`}>
          <div class="skeleton-bar ph-block"></div>
        </div>
        <span class={`${kind}-count`}>
          <span class="ph">0</span>
        </span>
      </div>
    {/each}
  </div>
{/snippet}

<svelte:head>
  <title>Insights — Forge Board</title>
  <meta
    name="description"
    content="CI status, busiest repositories, pull request and issue age, and API rate limits across your tracked repositories."
  />
  <style>
    .insights-wrap {
      max-width: 1400px;
      margin: 0 auto;
      padding: 28px 0 64px;
    }
    .insights-wrap .tabpanel {
      padding-top: 18px;
    }
    /* Two columns for the charts once there is room for two (#6195). */
    @media (min-width: 1100px) {
      .insights-cards {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        column-gap: 18px;
      }
      .insights-cards > * {
        grid-column: 1 / -1;
      }
      .insights-cards > .half {
        grid-column: auto;
      }
      /* Backlog is as tall as the two cards beside it (#8502). */
      .insights-cards > .bl {
        grid-row: span 2;
      }
    }
    .insights-header {
      margin-bottom: 8px;
    }
    .insights-header h1 {
      font-size: 1.1875rem;
      margin: 0;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      box-shadow: var(--shadow);
      padding: 22px 22px 20px;
      margin-bottom: 18px;
    }
    .card h2 {
      font-size: 0.8125rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--ink-2);
      margin: 0 0 4px;
    }
    .card .hint {
      font-size: 0.78125rem;
      color: var(--ink-3);
      margin: 0 0 16px;
    }
    .under-bar.on-room {
      display: grid;
      align-items: start;
    }
    .under-bar.on-room > * {
      grid-area: 1 / 1;
    }
    .filtered-note {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }
    .filtered-note p {
      margin: 0;
      font-size: 0.8125rem;
      color: var(--ink);
    }
    .filter-controls > .hint {
      flex: 1 1 100%;
      margin: 0;
    }
    .empty-state {
      font-size: 0.78125rem;
      color: var(--ink-3);
      margin: 0;
    }

    /* ---- CI status bar chart ---- */
    /* <= 24px thick per the house dataviz mark spec; the two-space gap
       between rows is what separates them, not a border. */
    .ci-bars {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin: 0 0 18px;
    }
    .ci-bar-row {
      display: grid;
      grid-template-columns: 88px 1fr 32px;
      align-items: center;
      gap: 10px;
    }
    .ci-bar-label {
      font-size: 0.78125rem;
      color: var(--ink-2);
    }
    .ci-bar-track {
      height: 16px;
      border-radius: 8px;
      background: var(--surface-sunken);
      overflow: hidden;
    }
    .ci-bar-fill {
      height: 100%;
      border-radius: 8px;
      min-width: 2px;
    }
    .ci-bar-fill.ci-good {
      background: var(--good);
    }
    .ci-bar-fill.ci-critical {
      background: var(--critical);
    }
    .ci-bar-fill.ci-warning {
      background: var(--warning);
    }
    .ci-bar-fill.ci-queued {
      background: var(--queued);
    }
    .ci-bar-fill.ci-neutral {
      background: var(--neutral);
    }
    /* Each count's link, at least 24px each way (#6197). */
    .count-link {
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      min-width: 24px;
      min-height: 24px;
      color: var(--accent-text);
      text-decoration: underline;
      text-decoration-thickness: 1px;
      text-underline-offset: 3px;
    }
    /* Heavier on hover and focus, so the link answers the pointer (#8356). */
    .count-link:hover,
    .count-link:focus-visible {
      text-decoration-thickness: 2px;
    }
    .count-split {
      grid-column: 1 / -1;
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0 14px;
      font-size: 0.71875rem;
      color: var(--ink-2);
    }
    .count-split a {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
    }
    /* A count going down is wider than its end: it grows leftwards. */
    .ci-count,
    .rank-count {
      --count-left: auto;
    }
    .ci-count {
      /* As tall as a count's link, linked or not, so the chart's height does
         not depend on its counts and can be held while loading (#8453). */
      display: flex;
      align-items: center;
      justify-content: flex-end;
      min-height: 24px;
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-size: 0.78125rem;
      color: var(--ink);
      text-align: right;
    }
    /* A thumb needs 44px (#1753). */
    @media (width <= 760px), (max-height: 440px) and (orientation: landscape) {
      .count-link {
        min-width: 44px;
        min-height: 44px;
      }
      .ci-bar-row {
        grid-template-columns: 88px 1fr 44px;
      }
      .ci-count {
        min-height: 44px;
      }
    }

    /* ---- repo ranking (single neutral hue — repo identity rides the
       label, not a color, since a fixed categorical hue order doesn't
       scale past a handful of repos) ---- */
    .rank-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin: 0 0 8px;
      padding: 0;
      list-style: none;
    }
    /* Across the whole card, the ten run down two columns (#8502). */
    @media (min-width: 761px) {
      .rank-list.rank-wide {
        display: grid;
        grid-auto-flow: column;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        grid-template-rows: repeat(5, auto);
        column-gap: 32px;
      }
    }
    .rank-row {
      display: grid;
      grid-template-columns: 1fr 28px;
      align-items: center;
      gap: 8px;
    }
    @media (width <= 760px), (max-height: 440px) and (orientation: landscape) {
      .rank-row {
        grid-template-columns: 1fr 44px;
      }
    }
    .rank-label {
      font-size: 0.78125rem;
      color: var(--ink-2);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .rank-label .forge-badge {
      margin-right: 6px;
    }
    /* The hover label (#7422) takes the name's cell, flush right, so it sits
       left of the count and never leaves the row. The name and count are
       placed outright so the label does not push them to another cell. */
    .rank-row .rank-label {
      grid-area: 1 / 1;
    }
    .rank-row .rank-count {
      grid-area: 1 / 2;
    }
    .rank-row [data-chart-label] {
      position: static;
      grid-area: 1 / 1;
      justify-self: end;
      max-width: 100%;
      transform: none;
    }
    .rank-track {
      grid-column: 1 / -1;
      height: 8px;
      border-radius: 4px;
      background: var(--surface-sunken);
      overflow: hidden;
    }
    .rank-fill {
      height: 100%;
      border-radius: 4px;
      min-width: 2px;
      background: var(--neutral);
    }
    .rank-count {
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-size: 0.78125rem;
      color: var(--ink);
      text-align: right;
    }
    .rank-more {
      font-size: 0.71875rem;
      color: var(--ink-3);
      margin: 4px 0 0;
    }

    /* ---- pull request age histogram — one sequential hue, a magnitude
       encoding, not identity ---- */
    .age-bars {
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin: 0 0 18px;
    }
    .age-bar-row {
      display: grid;
      grid-template-columns: 88px 1fr 32px;
      align-items: center;
      gap: 10px;
    }
    .age-bar-label {
      font-size: 0.78125rem;
      color: var(--ink-2);
    }
    .age-bar-track {
      height: 16px;
      border-radius: 8px;
      background: var(--surface-sunken);
      overflow: hidden;
    }
    .age-bar-fill {
      height: 100%;
      border-radius: 8px;
      min-width: 2px;
      background: var(--accent);
    }
    .age-count {
      --count-left: auto;
      font-family: "IBM Plex Mono", ui-monospace, monospace;
      font-size: 0.78125rem;
      color: var(--ink);
      text-align: right;
    }

    /* ---- rate-limit headroom — colored by status (how healthy the
       budget is), never by forge identity: --tone-slate/--tone-orange don't
       pass as chart-mark fills (validated against the house dataviz palette
       checker — they were designed as badge text/background, not data
       marks) ---- */
    .rate-limit-row {
      margin: 0 0 18px;
    }
    .rate-limit-row:last-child {
      margin-bottom: 0;
    }
    /* The chart's rows take 10px of padding and the chart gives it back as a
       negative margin, so what sits outside a row takes it too (#7422). */
    #rate-limit-list .rate-limit-forge-name,
    #rate-limit-list .rate-limit-budget:not([data-chart-row]) {
      padding-inline: 10px;
    }
    .rate-limit-forge-name {
      font-size: 0.8125rem;
      font-weight: 600;
      color: var(--ink);
      margin: 0 0 8px;
    }
    .rate-limit-budgets {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
    }
    @media (max-width: 480px) {
      .rate-limit-budgets {
        grid-template-columns: 1fr;
      }
    }

    /* ---- filters — one row above the content it scopes, same as the
       dataviz house rule. .filter-bar and the Forge FilterGroup's pills
       come from style.css, shared with the main dashboard's own filter
       bar. ---- */
  </style>
</svelte:head>

<div class="insights-wrap">
  <div class="insights-header">
    <h1>Insights</h1>
  </div>
  <ReadFailureAlert />
  <FirstRefreshStatus pending={showSkeleton} subject="insights" srOnly />
  <!-- Always here, so a screen reader hears it arrive (#8453). -->
  <p class="sr-only" role="status" data-testid="closed-status">
    {closedWaited
      ? `Loading closed ${tab === "pull-requests" ? "pull requests" : "issues"}…`
      : ""}
  </p>

  <Tabs
    label="Insights"
    tabs={[...INSIGHTS_TABS]}
    selected={tab}
    onselect={selectTab}
  >
    {#snippet panel(id)}
      <!-- The filter bar stays mounted on every tab, so its picks stay wired;
           the rate limits take no filter, so it is hidden there. -->
      <div
        class="filter-bar optional-narrow"
        hidden={id === "api-limits"}
        role="search"
        aria-label="Filter Insights charts"
        tabindex="-1"
        bind:this={filterBarEl}
      >
        <div class="filter-bar-top">
          <span class="filter-group-label bar-label" aria-hidden="true">
            Search
          </span>
          <span class="search-wrap">
            <input
              class="col-filter filter-field"
              id="insights-title-filter"
              data-col="title"
              type="text"
              maxlength={Filters.MAX_TITLE}
              placeholder="Title"
              aria-label="Filter by title"
              list="shared-title-options"
              autocomplete="off"
              bind:this={titleBox}
            />
            <button
              type="button"
              class="search-clear"
              aria-label="Clear title filter"
              aria-controls="insights-title-filter"
              bind:this={titleClear}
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
          <datalist id="shared-title-options" bind:this={sharedTitleDatalist}
          ></datalist>
        </div>
        <div class="filter-controls" id="filter-controls">
          <!-- Only configuration hides it (#6171), so a one-forge setup never
               draws it, not even before the first read (#4273). -->
          <FilterGroup
            label="Forge"
            id="insights-forge"
            hidden={forgeList.length < 2}
          >
            <FilterPill
              data-forge-pill=""
              pressed={forgeGroup.pressed("")}
              hidden={forgeGroup.shared !== undefined}
              onclick={() => pickForge("")}
            >
              All
            </FilterPill>
            {#each forgeList as forge (forge.id)}
              {const open = $derived(
                forgeCounts && (forgeCounts[forge.id] ?? 0),
              )}
              <FilterPill
                data-forge-pill={forge.id}
                forge={forge.id}
                count={open}
                noMatch={open === 0 && !forgeGroup.pressed(forge.id)}
                pressed={forgeGroup.pressed(forge.id)}
                onclick={() => forgeGroup.press(forge.id, pickForge)}
              >
                {forge.label}
              </FilterPill>
            {/each}
          </FilterGroup>
          <span class="filter-group-label bar-label" aria-hidden="true">
            Narrow to
          </span>
          <div class="sheet-field">
            <span class="sheet-field-label" aria-hidden="true">Repository</span>
            <div id="shared-repo-filter" bind:this={repoHost}></div>
          </div>
          <div class="sheet-field">
            <span class="sheet-field-label" aria-hidden="true">Author</span>
            <div id="shared-author-filter" bind:this={authorHost}></div>
          </div>
          <div class="sheet-field">
            <span class="sheet-field-label" aria-hidden="true">Label</span>
            <div id="shared-label-filter" bind:this={labelHost}></div>
          </div>
          <FilterToggle
            id="issue-hide-dependency-dashboard"
            pressed={hideDependencyDashboard}
            hidden={id !== "issues" ||
              !issueSettingsKnown ||
              settingsHideDependencyDashboard}
            onclick={() => {
              hideDependencyDashboard = !hideDependencyDashboard;
              toggleHideDependencyDashboard();
            }}
          >
            Hide Dependency Dashboard
          </FilterToggle>
        </div>
        <div class="result-bar" id="result-bar">
          <button
            type="button"
            class="filters-trigger"
            id="filters-button"
            aria-haspopup="dialog"
            aria-expanded="false"
            aria-controls="filter-sheet"
            bind:this={filtersButton}
          >
            Filters
          </button>
          <ClearFiltersButton
            id="clear-filters-button"
            disabled={filterCount === 0}
            onclick={clearFilters}
          />
        </div>
      </div>

      <FilterSheet />

      <!-- Saved picks not offered here (#1620), under the bar as on the list pages. -->
      <div class={["under-bar", noteOnRoom && "on-room"]}>
        <div hidden={id === "api-limits"}>
          <HeldPicks
            picks={heldList}
            room={heldRoom}
            onclear={releaseHeldPick}
          />
        </div>

        <!-- Always in the page, so a screen reader hears the note arrive. -->
        <div class="filtered-note">
          <p role="status">{awaiting ? "" : filteredNote}</p>
        </div>
      </div>

      <div class="insights-cards">
        {#if id === "issues"}
          <BacklogCard
            kind="issues"
            read={cardRead(issuesState)}
            closed={closedIssueItems}
            open={issueItems}
            filling={closedIssues.current.filling}
            windowDays={closedIssues.current.windowDays}
            unfilteredClosed={closedIssues.current.items}
            unfilteredOpen={lastSnapshot.issues}
            bind:period={closePeriod}
            {now}
            {view}
          />

          <TimeToCloseCard
            kind="issues"
            read={cardRead(issuesState)}
            items={closedIssueItems}
            filling={closedIssues.current.filling}
            windowDays={closedIssues.current.windowDays}
            unfiltered={closedIssues.current.items}
            bind:period={closePeriod}
            {now}
            {view}
          />

          <div class="card half" aria-busy={awaiting ? "true" : undefined}>
            <h2>Issue age</h2>
            <p class="hint">
              How long currently open issues have been sitting.
            </p>

            {#if awaiting || readFailedEmpty || issueItems.length === 0}
              <ReservedSpace loading={awaiting}>
                {#snippet message()}
                  {#if readFailedEmpty}
                    <p class="empty-state">Data unavailable</p>
                  {:else}
                    <p class="empty-state" id="issue-age-empty">{noIssues}</p>
                  {/if}
                {/snippet}
                {@render barsGhost(AGE_BUCKETS, "age")}
              </ReservedSpace>
            {:else}
              <AgeChart
                id="issue-age"
                name="Issue age"
                caption="Open issue counts by age"
                counts={issueAgeHistogram.counts}
                maxCount={issueAgeHistogram.maxCount}
                motion={issueAgeMotion}
              />
            {/if}
          </div>

          <div class="card" aria-busy={awaiting ? "true" : undefined}>
            <h2 id="repo-issue-ranking-heading">Busiest repos</h2>
            <p class="hint">
              Tracked repos ranked by how many open issues they currently have,
              up to ten.
            </p>

            {#if awaiting}
              {#if showSkeleton}<ListSkeleton rows={3} />{/if}
            {:else if readFailedEmpty}
              <p class="empty-state">Data unavailable</p>
            {:else if issueRepoRanking.top.length === 0}
              <p class="empty-state" id="repo-issue-ranking-empty">
                {noIssues}
              </p>
            {:else}
              <!-- list-style: none drops list semantics in WebKit without the role. -->
              <ul
                class="rank-list rank-wide"
                id="repo-issue-ranking"
                role="list"
                aria-labelledby="repo-issue-ranking-heading"
                data-chart
                {@attach chartHover}
              >
                {#each issueRepoRanking.top as entry (Filters.repoKey(entry.forge, entry.repo))}
                  {const share = $derived(
                    openShareLabel(entry.count, issueItems.length),
                  )}
                  <li
                    class="rank-row"
                    data-repo={entry.repo}
                    data-chart-row
                    aria-label={`${entry.repo}: ${entry.count}, ${share}`}
                  >
                    <span class="rank-label" title={entry.repo}>
                      <ForgeBadge forge={entry.forge} />
                      {entry.repo}
                    </span>
                    <span class="rank-count">
                      {@render countLink(
                        "issues",
                        entry.count,
                        { repo: entry },
                        issueRankMotion.text(rankKey(entry)),
                      )}
                    </span>
                    <div class="rank-track" aria-hidden="true">
                      <div
                        class="rank-fill"
                        data-chart-bar
                        style={`width: ${issueRankMotion.bar(rankKey(entry), barSize(entry.count, issueRepoRanking.maxCount))}%`}
                      ></div>
                    </div>
                    <span data-chart-label aria-hidden="true">{share}</span>
                  </li>
                {/each}
              </ul>
              {#if issueRepoRanking.remaining > 0}
                <p class="rank-more" id="repo-issue-ranking-more">
                  +{issueRepoRanking.remaining} more
                </p>
              {/if}
            {/if}
          </div>
        {:else if id === "pull-requests"}
          <BacklogCard
            kind="pulls"
            read={cardRead(pullsState)}
            closed={closedPullItems}
            open={prItems}
            filling={closedPulls.current.filling}
            windowDays={closedPulls.current.windowDays}
            unfilteredClosed={closedPulls.current.items}
            unfilteredOpen={lastSnapshot.pullRequests}
            bind:period={closePeriod}
            {now}
            {view}
          />

          <TimeToCloseCard
            kind="pulls"
            read={cardRead(pullsState)}
            items={closedPullItems}
            filling={closedPulls.current.filling}
            windowDays={closedPulls.current.windowDays}
            unfiltered={closedPulls.current.items}
            bind:period={closePeriod}
            {now}
            {view}
          />

          <div class="card half" aria-busy={awaiting ? "true" : undefined}>
            <h2>Pull request age</h2>
            <p class="hint">
              How long currently open pull requests have been sitting.
            </p>

            {#if awaiting || readFailedEmpty || prItems.length === 0}
              <ReservedSpace loading={awaiting}>
                {#snippet message()}
                  {#if readFailedEmpty}
                    <p class="empty-state">Data unavailable</p>
                  {:else}
                    <p class="empty-state" id="pr-age-empty">{noPulls}</p>
                  {/if}
                {/snippet}
                {@render barsGhost(AGE_BUCKETS, "age")}
              </ReservedSpace>
            {:else}
              <AgeChart
                id="pr-age"
                name="Pull request age"
                caption="Open pull request counts by age"
                counts={prAgeHistogram.counts}
                maxCount={prAgeHistogram.maxCount}
                motion={prAgeMotion}
              />
            {/if}
          </div>

          <div class="card half" aria-busy={awaiting ? "true" : undefined}>
            <h2>CI status</h2>
            <p class="hint">
              The combined check result across every currently open pull
              request, broken out by state.
            </p>

            {#if awaiting || readFailedEmpty || prItems.length === 0}
              <ReservedSpace loading={awaiting}>
                {#snippet message()}
                  {#if readFailedEmpty}
                    <p class="empty-state">Data unavailable</p>
                  {:else}
                    <p class="empty-state" id="ci-status-empty">{noPulls}</p>
                  {/if}
                {/snippet}
                {@render barsGhost(CI_STATES, "ci")}
              </ReservedSpace>
            {:else}
              <!-- Each row names itself with its share; the table below says the same
                   as a table (#6203). The links stay readable and reachable. -->
              <div
                class="ci-bars"
                id="ci-status-chart"
                role="group"
                aria-label="CI status"
                data-chart
                {@attach chartHover}
              >
                {#each CI_STATES as state (state.key)}
                  {const count = $derived(ciCounts[state.key])}
                  {const pct = $derived(
                    prItems.length > 0 ? (count / prItems.length) * 100 : 0,
                  )}
                  {const share = $derived(shareLabel(count, prItems.length))}
                  {const parts = $derived(
                    splitByList(
                      prItems.filter((item) => ciBarOf(item) === state.key),
                    ),
                  )}
                  <div
                    class="ci-bar-row"
                    data-ci-status={state.key}
                    data-chart-row
                    data-empty={count === 0 ? "" : undefined}
                    role="group"
                    aria-label={`${state.label}: ${share}`}
                  >
                    <span class="ci-bar-label" aria-hidden="true">
                      {state.label}
                    </span>
                    <div
                      class="ci-bar-track"
                      aria-hidden="true"
                      data-chart-track
                    >
                      <div
                        class={`ci-bar-fill ${state.className}`}
                        data-chart-bar
                        style={`width: ${ciMotion.bar(state.key, pct)}%`}
                      ></div>
                    </div>
                    <span
                      class="ci-count"
                      aria-hidden={parts.length === 1 ? undefined : "true"}
                    >
                      {#if parts.length === 1}
                        {@render countLink(
                          parts[0].list,
                          count,
                          { ci: state.key },
                          ciMotion.text(state.key),
                        )}
                      {:else}
                        <CountUp
                          value={count}
                          step={ciMotion.text(state.key)}
                        />
                      {/if}
                    </span>
                    {@render splitLinks(parts, { ci: state.key })}
                    <span data-chart-label aria-hidden="true">{share}</span>
                  </div>
                {/each}
              </div>

              <div class="sr-only">
                <table id="ci-status-table">
                  <caption class="sr-only">
                    CI status counts across open pull requests
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Status</th>
                      <th scope="col">Count</th>
                      <th scope="col">Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each CI_STATES as state (state.key)}
                      <tr>
                        <td>{state.label}</td>
                        <td class="num">{ciCounts[state.key]}</td>
                        <td class="num">
                          {prItems.length > 0
                            ? Math.round(
                                (ciCounts[state.key] / prItems.length) * 100,
                              )
                            : 0}%
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {/if}
          </div>

          <div class="card half" aria-busy={awaiting ? "true" : undefined}>
            <h2 id="repo-pr-ranking-heading">Busiest repos</h2>
            <p class="hint">
              Tracked repos ranked by how many open pull requests they currently
              have, up to ten.
            </p>

            {#if awaiting}
              {#if showSkeleton}<ListSkeleton rows={3} />{/if}
            {:else if readFailedEmpty}
              <p class="empty-state">Data unavailable</p>
            {:else if prRepoRanking.top.length === 0}
              <p class="empty-state" id="repo-pr-ranking-empty">{noPulls}</p>
            {:else}
              <!-- list-style: none drops list semantics in WebKit without the role. -->
              <ul
                class="rank-list"
                id="repo-pr-ranking"
                role="list"
                aria-labelledby="repo-pr-ranking-heading"
                data-chart
                {@attach chartHover}
              >
                {#each prRepoRanking.top as entry (Filters.repoKey(entry.forge, entry.repo))}
                  {const parts = $derived(splitByList(pullsIn(entry)))}
                  {const share = $derived(
                    openShareLabel(entry.count, prItems.length),
                  )}
                  <li
                    class="rank-row"
                    data-repo={entry.repo}
                    data-chart-row
                    aria-label={`${entry.repo}: ${entry.count}, ${share}`}
                  >
                    <span class="rank-label" title={entry.repo}>
                      <ForgeBadge forge={entry.forge} />
                      {entry.repo}
                    </span>
                    <span class="rank-count">
                      {#if parts.length === 1}
                        {@render countLink(
                          parts[0].list,
                          entry.count,
                          { repo: entry },
                          prRankMotion.text(rankKey(entry)),
                        )}
                      {:else}
                        <CountUp
                          value={entry.count}
                          step={prRankMotion.text(rankKey(entry))}
                        />
                      {/if}
                    </span>
                    {@render splitLinks(parts, { repo: entry })}
                    <div class="rank-track" aria-hidden="true">
                      <div
                        class="rank-fill"
                        data-chart-bar
                        style={`width: ${prRankMotion.bar(rankKey(entry), barSize(entry.count, prRepoRanking.maxCount))}%`}
                      ></div>
                    </div>
                    <span data-chart-label aria-hidden="true">{share}</span>
                  </li>
                {/each}
              </ul>
              {#if prRepoRanking.remaining > 0}
                <p class="rank-more" id="repo-pr-ranking-more">
                  +{prRepoRanking.remaining} more
                </p>
              {/if}
            {/if}
          </div>
        {:else}
          <div class="card" aria-busy={awaiting ? "true" : undefined}>
            <h2>API rate limits</h2>
            <p class="hint">
              How much of each forge's API budget is left before a refresh
              starts failing. Not every forge reports one.
            </p>

            {#if showSkeleton}<ListSkeleton rows={3} />{/if}
            <!-- Each reported budget is a row; the list is one tab stop (#7422). The
                 attachment reads the budgets so a row that appears or goes is picked up. -->
            <div
              id="rate-limit-list"
              role="group"
              aria-label="API rate limits"
              data-chart
              {@attach (list) => {
                void limitRows;
                return chartHover(list);
              }}
            >
              {#each lastSnapshot.forges as f, i (`${f.forge}#${i}`)}
                {const label = $derived(forgeLabelOf(f.forge))}
                <div class="rate-limit-row" data-forge={f.forge}>
                  <h3 class="rate-limit-forge-name">
                    <ForgeMark forge={f.forge} />{label}
                  </h3>
                  <div class="rate-limit-budgets">
                    {#each BUDGET_NAMES as name (name)}
                      <RateLimitGauge
                        kind={budgetLabel(name)}
                        budget={budgetNamed(f, name)}
                        {now}
                        chart
                        forge={label}
                        limitKind={f.capabilities?.rateLimitKind}
                      />
                    {/each}
                  </div>
                </div>
              {/each}
            </div>
          </div>

          <ActionsAllowanceCard
            after={answered()}
            offered={lastSnapshot.forges.some(
              (f) => f.capabilities?.actionsAllowance,
            )}
            {signedOut}
          />
        {/if}
      </div>
    {/snippet}
  </Tabs>
</div>
